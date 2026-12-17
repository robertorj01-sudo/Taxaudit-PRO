import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Carrega configuração pública do projeto Firebase para validar ID tokens sem exigir IAM
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = process.env.GOOGLE_CLOUD_PROJECT || '';
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const parsedConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
      projectId?: string;
    };
    if (parsedConfig.projectId) {
      firebaseProjectId = parsedConfig.projectId;
    }
  } catch {
    // Fallback para variável de ambiente
  }
}

const adminApp =
  getApps().length > 0
    ? getApp()
    : initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : {});
const adminAuth = getAuth(adminApp);

interface A1PublicMetadata {
  instalado: boolean;
  tipo: 'A1';
  nomeArquivo: string;
  titular: string;
  cnpjVinculado: string;
  autoridadeCertificadora: string;
  numeroSerie: string;
  dataEmissao: string;
  dataValidade: string;
  diasParaExpirar: number;
  status: 'VALIDO' | 'EXPIRADO';
  tamanhoBytes: number;
  emMemoriaServidor: true;
  expiraSessaoEm: string;
}

interface A1VaultEntry {
  pfxBuffer: Buffer;
  senha: string;
  metadata: A1PublicMetadata;
  expiresAtMs: number;
}

interface AuthenticatedRequest extends Request {
  authUid?: string;
  authEmail?: string;
}

// Cofre estritamente em memória de processo (nunca gravado em disco, banco ou retornado ao navegador)
const a1Vault = new Map<string, A1VaultEntry>();
const VAULT_TTL_MS = 8 * 60 * 60 * 1000;

function pruneExpiredVaultEntries(): void {
  const now = Date.now();
  for (const [uid, entry] of a1Vault.entries()) {
    if (entry.expiresAtMs <= now) {
      entry.pfxBuffer.fill(0);
      a1Vault.delete(uid);
    }
  }
}

function formatCnpjFromDigits(digits: string): string {
  const clean = digits.replace(/\D/g, '').slice(0, 14);
  if (clean.length !== 14) return clean;
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12, 14)}`;
}

function extractCnpjFromCert(cert: forge.pki.Certificate): string {
  const cnAttr = cert.subject.attributes.find(attr => attr.shortName === 'CN' || attr.name === 'commonName');
  const cnVal = typeof cnAttr?.value === 'string' ? cnAttr.value : '';
  const cnMatch = cnVal.match(/(\d{14})/);
  if (cnMatch) {
    return formatCnpjFromDigits(cnMatch[1]);
  }

  for (const attr of cert.subject.attributes) {
    if (typeof attr.value === 'string') {
      const m = attr.value.match(/(\d{14})/);
      if (m) return formatCnpjFromDigits(m[1]);
    }
  }
  return '';
}

function parsePfxCertificate(
  pfxBuffer: Buffer,
  passphrase: string,
  nomeArquivo: string
): A1PublicMetadata {
  // 1. Validação criptográfica nativa via OpenSSL (verifica integridade MAC e senha do PKCS#12)
  tls.createSecureContext({
    pfx: pfxBuffer,
    passphrase
  });

  // 2. Extração de metadados X.509 com node-forge
  const binaryDer = pfxBuffer.toString('binary');
  const p12Asn1 = forge.asn1.fromDer(binaryDer);
  const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, passphrase);

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
  const bagList = certBags[forge.pki.oids.certBag] || [];
  const firstCert = bagList.find(b => Boolean(b.cert))?.cert;

  if (!firstCert) {
    throw new Error('Nenhum certificado X.509 encontrado dentro do arquivo .pfx/.p12.');
  }

  const cnAttr = firstCert.subject.attributes.find(a => a.shortName === 'CN' || a.name === 'commonName');
  const issuerCnAttr = firstCert.issuer.attributes.find(
    a => a.shortName === 'CN' || a.shortName === 'O' || a.name === 'commonName'
  );

  const notBefore = firstCert.validity.notBefore;
  const notAfter = firstCert.validity.notAfter;
  const now = new Date();
  const diasParaExpirar = Math.ceil((notAfter.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  const status: 'VALIDO' | 'EXPIRADO' = diasParaExpirar > 0 ? 'VALIDO' : 'EXPIRADO';

  return {
    instalado: true,
    tipo: 'A1',
    nomeArquivo: nomeArquivo.replace(/[^a-zA-Z0-9_.\-]/g, '_').slice(0, 120),
    titular: typeof cnAttr?.value === 'string' ? cnAttr.value : 'Titular ICP-Brasil',
    cnpjVinculado: extractCnpjFromCert(firstCert),
    autoridadeCertificadora:
      typeof issuerCnAttr?.value === 'string' ? issuerCnAttr.value : 'Autoridade Certificadora ICP-Brasil',
    numeroSerie: firstCert.serialNumber || 'N/D',
    dataEmissao: notBefore.toISOString().slice(0, 10),
    dataValidade: notAfter.toISOString().slice(0, 10),
    diasParaExpirar,
    status,
    tamanhoBytes: pfxBuffer.length,
    emMemoriaServidor: true,
    expiraSessaoEm: new Date(Date.now() + VAULT_TTL_MS).toISOString()
  };
}

async function verifyFirebaseCaller(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      sucesso: false,
      erro: 'Autenticação obrigatória. Faça login com sua conta Google.'
    });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ sucesso: false, erro: 'Token de autenticação ausente.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({
        sucesso: false,
        erro: 'E-mail não verificado na conta autenticada.'
      });
      return;
    }
    req.authUid = decoded.uid;
    req.authEmail = decoded.email || '';
    next();
  } catch {
    res.status(401).json({
      sucesso: false,
      erro: 'Sessão inválida ou expirada. Faça login novamente.'
    });
  }
}

const UF_TO_CUF: Record<string, string> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17',
  MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27',
  SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41',
  SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53'
};

// Hosts oficiais permitidos para Distribuição DF-e (previne qualquer manipulação de destino)
const SEFAZ_DFE_HOSTS: Record<'1' | '2', string> = {
  '1': 'www1.nfe.fazenda.gov.br',
  '2': 'hom1.nfe.fazenda.gov.br'
};

function executarDistribuicaoDfeMtls(params: {
  pfxBuffer: Buffer;
  senha: string;
  cnpjLimpo: string;
  cUf: string;
  ambiente: '1' | '2';
  ultimoNsu: string;
}): Promise<{
  conectado: boolean;
  cStat: string;
  xMotivo: string;
  ultNSU: string;
  maxNSU: string;
  documentosXml: string[];
}> {
  const host = SEFAZ_DFE_HOSTS[params.ambiente];
  const nsuPadded = params.ultimoNsu.replace(/\D/g, '').padStart(15, '0').slice(0, 15);
  const soapEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">
  <soap12:Body>
    <nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe">
      <nfeDadosMsg>
        <distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">
          <tpAmb>${params.ambiente}</tpAmb>
          <cUFAutor>${params.cUf}</cUFAutor>
          <CNPJ>${params.cnpjLimpo}</CNPJ>
          <distNSU>
            <ultNSU>${nsuPadded}</ultNSU>
          </distNSU>
        </distDFeInt>
      </nfeDadosMsg>
    </nfeDistDFeInteresse>
  </soap12:Body>
</soap12:Envelope>`;

  return new Promise(resolve => {
    const req = https.request(
      {
        hostname: host,
        port: 443,
        path: '/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
        method: 'POST',
        pfx: params.pfxBuffer,
        passphrase: params.senha,
        timeout: 12000,
        headers: {
          'Content-Type': 'application/soap+xml; charset=utf-8',
          'Content-Length': Buffer.byteLength(soapEnvelope, 'utf-8')
        }
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const xmlResp = Buffer.concat(chunks).toString('utf-8');
          const cStatMatch = xmlResp.match(/<cStat>(\d+)<\/cStat>/);
          const xMotivoMatch = xmlResp.match(/<xMotivo>([^<]+)<\/xMotivo>/);
          const ultNsuMatch = xmlResp.match(/<ultNSU>(\d+)<\/ultNSU>/);
          const maxNsuMatch = xmlResp.match(/<maxNSU>(\d+)<\/maxNSU>/);

          const documentosXml: string[] = [];
          const docZipRegex = /<docZip[^>]*>([^<]+)<\/docZip>/g;
          let m: RegExpExecArray | null = docZipRegex.exec(xmlResp);
          while (m) {
            try {
              const gzBuffer = Buffer.from(m[1], 'base64');
              const plainXml = zlib.gunzipSync(gzBuffer).toString('utf-8');
              if (plainXml.includes('<infNFe') || plainXml.includes('<resNFe')) {
                documentosXml.push(plainXml);
              }
            } catch {
              // Ignora bloco docZip corrompido
            }
            m = docZipRegex.exec(xmlResp);
          }

          resolve({
            conectado: res.statusCode === 200,
            cStat: cStatMatch?.[1] || String(res.statusCode || '0'),
            xMotivo: xMotivoMatch?.[1] || 'Resposta recebida da SEFAZ Nacional (DF-e).',
            ultNSU: ultNsuMatch?.[1] || nsuPadded,
            maxNSU: maxNsuMatch?.[1] || nsuPadded,
            documentosXml
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({
        conectado: false,
        cStat: 'TIMEOUT',
        xMotivo:
          'Tempo limite atingido ao contatar o WebService SEFAZ DF-e. Utilize a Importação Assistida de XMLs/SPED/e-CAC.',
        ultNSU: nsuPadded,
        maxNSU: nsuPadded,
        documentosXml: []
      });
    });

    req.on('error', err => {
      resolve({
        conectado: false,
        cStat: 'REDE_INDISPONIVEL',
        xMotivo: `Conexão mTLS com SEFAZ indisponível neste ambiente (${err.message}). Utilize a Importação Assistida de XMLs/SPED/e-CAC.`,
        ultNSU: nsuPadded,
        maxNSU: nsuPadded,
        documentosXml: []
      });
    });

    req.write(soapEnvelope);
    req.end();
  });
}

type CicloAssinaturaServer = 'mensal' | 'semestral' | 'anual' | 'bienal';
type GatewayPagamentoServer = 'asaas' | 'mercadopago' | 'stripe' | 'sandbox';
type MetodoPagamentoServer = 'PIX' | 'CARTAO' | 'BOLETO';

interface PlanoServerDef {
  ciclo: CicloAssinaturaServer;
  meses: number;
  valorCiclo: number;
  titulo: string;
}

const ASSINATURA_CATALOG: Record<CicloAssinaturaServer, PlanoServerDef> = {
  mensal: { ciclo: 'mensal', meses: 1, valorCiclo: 149, titulo: 'TaxAudit PRO Mensal' },
  semestral: { ciclo: 'semestral', meses: 6, valorCiclo: 774, titulo: 'TaxAudit PRO Semestral (6 meses)' },
  anual: { ciclo: 'anual', meses: 12, valorCiclo: 1368, titulo: 'TaxAudit PRO Anual (12 meses)' },
  bienal: { ciclo: 'bienal', meses: 24, valorCiclo: 2376, titulo: 'TaxAudit PRO Bienal (24 meses)' }
};

interface CheckoutSessionEntry {
  checkoutId: string;
  uid: string;
  empresaId: string;
  cnpj: string;
  razaoSocial: string;
  email: string;
  ciclo: CicloAssinaturaServer;
  valorCiclo: number;
  renovacaoAutomatica: boolean;
  metodoPagamento: MetodoPagamentoServer;
  gateway: GatewayPagamentoServer;
  modoSandbox: boolean;
  gatewayPaymentId?: string;
  checkoutUrl?: string;
  statusPagamento: 'PENDENTE' | 'APROVADO' | 'FALHOU';
  dataInicioAssinatura?: string;
  dataExpiracao?: string;
  createdAtMs: number;
}

const checkoutVault = new Map<string, CheckoutSessionEntry>();
const CHECKOUT_TTL_MS = 24 * 60 * 60 * 1000;
const SUBSCRIPTION_HMAC_SECRET =
  process.env.SUBSCRIPTION_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

function pruneExpiredCheckouts(): void {
  const now = Date.now();
  for (const [id, item] of checkoutVault.entries()) {
    if (now - item.createdAtMs > CHECKOUT_TTL_MS) {
      checkoutVault.delete(id);
    }
  }
}

function addMonthsIsoDate(baseIso: string, months: number): string {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function resolveSafeAppUrl(): string {
  const candidate = (process.env.APP_URL || '').trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fallback local seguro
  }
  return `http://localhost:${PORT}`;
}

function safeTimingEqualHexOrUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function buildAssinaturaActivationPayload(session: CheckoutSessionEntry) {
  const inicio = session.dataInicioAssinatura || new Date().toISOString().slice(0, 10);
  const expira =
    session.dataExpiracao ||
    addMonthsIsoDate(inicio, ASSINATURA_CATALOG[session.ciclo].meses);
  const proofData = `${session.uid}:${session.empresaId}:${session.ciclo}:${expira}:${session.checkoutId}`;
  const comprovanteHmac = crypto
    .createHmac('sha256', SUBSCRIPTION_HMAC_SECRET)
    .update(proofData)
    .digest('hex')
    .slice(0, 32);

  return {
    plano: 'TAXAUDIT_PRO' as const,
    ciclo: session.ciclo,
    status: 'ativo' as const,
    dataInicioAssinatura: inicio,
    dataExpiracao: expira,
    renovacaoAutomatica: session.renovacaoAutomatica,
    gatewayPagamento: session.gateway,
    ultimoPagamentoId: session.gatewayPaymentId || session.checkoutId,
    valorCiclo: session.valorCiclo,
    comprovanteHmac
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Webhook de pagamento usa payload raw para validação criptográfica HMAC antes do parser JSON global
  app.post(
    '/api/webhooks/pagamento',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req: Request, res: Response) => {
      pruneExpiredCheckouts();
      const rawBuffer = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
      const rawBodyStr = rawBuffer.toString('utf-8');

      let eventPayload: Record<string, unknown> = {};
      try {
        eventPayload = JSON.parse(rawBodyStr) as Record<string, unknown>;
      } catch {
        res.status(400).json({ sucesso: false, erro: 'Payload JSON inválido no webhook.' });
        return;
      }

      const stripeSigHeader = req.headers['stripe-signature'];
      const mpSigHeader = req.headers['x-signature'];
      const asaasTokenHeader = req.headers['asaas-access-token'];

      let verifiedGateway: GatewayPagamentoServer | null = null;
      let targetCheckoutId = '';
      let targetGatewayPaymentId = '';
      let isPaidEvent = false;

      // 1. Verificação Asaas
      if (typeof asaasTokenHeader === 'string' && process.env.ASAAS_WEBHOOK_TOKEN) {
        if (!safeTimingEqualHexOrUtf8(asaasTokenHeader, process.env.ASAAS_WEBHOOK_TOKEN)) {
          res.status(401).json({ sucesso: false, erro: 'Token de webhook Asaas inválido.' });
          return;
        }
        verifiedGateway = 'asaas';
        const evt = String(eventPayload.event || '');
        const paymentObj = (eventPayload.payment || {}) as Record<string, unknown>;
        targetCheckoutId = String(paymentObj.externalReference || '');
        targetGatewayPaymentId = String(paymentObj.id || '');
        isPaidEvent = evt === 'PAYMENT_CONFIRMED' || evt === 'PAYMENT_RECEIVED';
      }
      // 2. Verificação Stripe
      else if (typeof stripeSigHeader === 'string' && process.env.STRIPE_WEBHOOK_SECRET) {
        const parts = Object.fromEntries(
          stripeSigHeader.split(',').map(p => p.split('='))
        ) as Record<string, string>;
        if (!parts.t || !parts.v1) {
          res.status(401).json({ sucesso: false, erro: 'Assinatura Stripe ausente.' });
          return;
        }
        const expectedSig = crypto
          .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
          .update(`${parts.t}.${rawBodyStr}`)
          .digest('hex');
        if (!safeTimingEqualHexOrUtf8(parts.v1, expectedSig)) {
          res.status(401).json({ sucesso: false, erro: 'Assinatura Stripe inválida.' });
          return;
        }
        verifiedGateway = 'stripe';
        const evtType = String(eventPayload.type || '');
        const dataObj = ((eventPayload.data as Record<string, unknown>)?.object ||
          {}) as Record<string, unknown>;
        targetCheckoutId = String(
          dataObj.client_reference_id ||
            ((dataObj.metadata as Record<string, unknown>)?.checkoutId || '')
        );
        targetGatewayPaymentId = String(dataObj.id || '');
        isPaidEvent =
          evtType === 'checkout.session.completed' || evtType === 'invoice.paid';
      }
      // 3. Verificação Mercado Pago
      else if (typeof mpSigHeader === 'string' && process.env.MERCADOPAGO_WEBHOOK_SECRET) {
        const mpParts = Object.fromEntries(
          mpSigHeader.split(',').map(p => p.trim().split('='))
        ) as Record<string, string>;
        const reqId = String(req.headers['x-request-id'] || '');
        const dataObj = (eventPayload.data || {}) as Record<string, unknown>;
        const dataId = String(dataObj.id || req.query['data.id'] || '');
        if (!mpParts.ts || !mpParts.v1 || !dataId) {
          res.status(401).json({ sucesso: false, erro: 'Assinatura Mercado Pago incompleta.' });
          return;
        }
        const manifest = `id:${dataId};request-id:${reqId};ts:${mpParts.ts};`;
        const expectedMp = crypto
          .createHmac('sha256', process.env.MERCADOPAGO_WEBHOOK_SECRET)
          .update(manifest)
          .digest('hex');
        if (!safeTimingEqualHexOrUtf8(mpParts.v1, expectedMp)) {
          res.status(401).json({ sucesso: false, erro: 'Assinatura Mercado Pago inválida.' });
          return;
        }
        verifiedGateway = 'mercadopago';
        targetCheckoutId = String(eventPayload.external_reference || '');
        targetGatewayPaymentId = dataId;
        isPaidEvent =
          String(eventPayload.action || '').includes('payment') ||
          String(eventPayload.type || '') === 'payment';
      } else {
        res.status(401).json({
          sucesso: false,
          erro: 'Webhook não autenticado ou segredo do provedor não configurado.'
        });
        return;
      }

      if (verifiedGateway && isPaidEvent) {
        const matched =
          (targetCheckoutId && checkoutVault.get(targetCheckoutId)) ||
          Array.from(checkoutVault.values()).find(
            s => targetGatewayPaymentId && s.gatewayPaymentId === targetGatewayPaymentId
          );

        if (matched) {
          const inicio = new Date().toISOString().slice(0, 10);
          matched.statusPagamento = 'APROVADO';
          matched.dataInicioAssinatura = inicio;
          matched.dataExpiracao = addMonthsIsoDate(
            inicio,
            ASSINATURA_CATALOG[matched.ciclo].meses
          );
          if (targetGatewayPaymentId) {
            matched.gatewayPaymentId = targetGatewayPaymentId;
          }
        }
      }

      res.json({ received: true, verifiedGateway });
    }
  );

  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/api/assinatura/config', (_req: Request, res: Response) => {
    const asaasConfigurado = Boolean(process.env.ASAAS_API_KEY);
    const mercadopagoConfigurado = Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN);
    const stripeConfigurado = Boolean(process.env.STRIPE_SECRET_KEY);
    const preferred = (process.env.PAYMENT_GATEWAY || '').toLowerCase();
    const gatewayPadrao: GatewayPagamentoServer =
      preferred === 'asaas' && asaasConfigurado
        ? 'asaas'
        : preferred === 'mercadopago' && mercadopagoConfigurado
        ? 'mercadopago'
        : preferred === 'stripe' && stripeConfigurado
        ? 'stripe'
        : asaasConfigurado
        ? 'asaas'
        : mercadopagoConfigurado
        ? 'mercadopago'
        : stripeConfigurado
        ? 'stripe'
        : 'sandbox';

    res.json({
      sucesso: true,
      asaasConfigurado,
      mercadopagoConfigurado,
      stripeConfigurado,
      gatewayPadrao,
      webhookEndpoint: '/api/webhooks/pagamento'
    });
  });

  app.post(
    '/api/assinatura/checkout',
    verifyFirebaseCaller,
    async (req: AuthenticatedRequest, res: Response) => {
      pruneExpiredCheckouts();
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }

      const body = req.body as {
        empresaId?: unknown;
        cnpj?: unknown;
        razaoSocial?: unknown;
        email?: unknown;
        ciclo?: unknown;
        metodoPagamento?: unknown;
        gateway?: unknown;
        renovacaoAutomatica?: unknown;
      };

      const ciclo = String(body.ciclo || '') as CicloAssinaturaServer;
      if (!Object.prototype.hasOwnProperty.call(ASSINATURA_CATALOG, ciclo)) {
        res.status(400).json({ sucesso: false, erro: 'Ciclo de assinatura inválido.' });
        return;
      }

      const planoDef = ASSINATURA_CATALOG[ciclo];
      const metodoPagamento: MetodoPagamentoServer =
        body.metodoPagamento === 'CARTAO'
          ? 'CARTAO'
          : body.metodoPagamento === 'BOLETO'
          ? 'BOLETO'
          : 'PIX';
      const renovacaoAutomatica =
        typeof body.renovacaoAutomatica === 'boolean' ? body.renovacaoAutomatica : true;
      const requestedGateway = String(body.gateway || 'sandbox') as GatewayPagamentoServer;
      const empresaId = String(body.empresaId || 'EMP-001').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'EMP-001';
      const cnpj = String(body.cnpj || '').replace(/\D/g, '').slice(0, 14);
      const razaoSocial = String(body.razaoSocial || 'Empresa TaxAudit PRO').trim().slice(0, 120);
      const email = String(body.email || req.authEmail || '').trim().slice(0, 160);

      const checkoutId = `CHK-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const appUrl = resolveSafeAppUrl();

      let activeGateway: GatewayPagamentoServer = 'sandbox';
      let modoSandbox = true;
      let checkoutUrl: string | undefined;
      let gatewayPaymentId: string | undefined;
      let pixCopiaECola: string | undefined;

      try {
        if (requestedGateway === 'stripe' && process.env.STRIPE_SECRET_KEY) {
          activeGateway = 'stripe';
          modoSandbox = false;
          const form = new URLSearchParams();
          form.append('mode', 'payment');
          form.append('success_url', `${appUrl}/?checkout_status=sucesso&checkout_id=${checkoutId}`);
          form.append('cancel_url', `${appUrl}/?checkout_status=cancelado&checkout_id=${checkoutId}`);
          form.append('client_reference_id', checkoutId);
          if (email) form.append('customer_email', email);
          form.append('line_items[0][quantity]', '1');
          form.append('line_items[0][price_data][currency]', 'brl');
          form.append('line_items[0][price_data][unit_amount]', String(planoDef.valorCiclo * 100));
          form.append('line_items[0][price_data][product_data][name]', planoDef.titulo);
          form.append('metadata[checkoutId]', checkoutId);
          form.append('metadata[uid]', uid);
          form.append('metadata[empresaId]', empresaId);
          form.append('metadata[ciclo]', ciclo);

          const stripeResp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: form.toString()
          });
          const stripeData = (await stripeResp.json()) as {
            id?: string;
            url?: string;
            error?: { message?: string };
          };
          if (!stripeResp.ok || !stripeData.url) {
            throw new Error(stripeData.error?.message || 'Erro ao criar sessão no Stripe.');
          }
          gatewayPaymentId = stripeData.id;
          checkoutUrl = stripeData.url;
        } else if (requestedGateway === 'mercadopago' && process.env.MERCADOPAGO_ACCESS_TOKEN) {
          activeGateway = 'mercadopago';
          modoSandbox = false;
          const mpResp = await fetch('https://api.mercadopago.com/checkout/preferences', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              items: [
                {
                  id: `taxaudit-pro-${ciclo}`,
                  title: planoDef.titulo,
                  quantity: 1,
                  currency_id: 'BRL',
                  unit_price: planoDef.valorCiclo
                }
              ],
              payer: email ? { email } : undefined,
              external_reference: checkoutId,
              notification_url: `${appUrl}/api/webhooks/pagamento`,
              back_urls: {
                success: `${appUrl}/?checkout_status=sucesso&checkout_id=${checkoutId}`,
                pending: `${appUrl}/?checkout_status=pendente&checkout_id=${checkoutId}`,
                failure: `${appUrl}/?checkout_status=cancelado&checkout_id=${checkoutId}`
              },
              auto_return: 'approved'
            })
          });
          const mpData = (await mpResp.json()) as {
            id?: string;
            init_point?: string;
            sandbox_init_point?: string;
            message?: string;
          };
          if (!mpResp.ok || (!mpData.init_point && !mpData.sandbox_init_point)) {
            throw new Error(mpData.message || 'Erro ao criar preferência no Mercado Pago.');
          }
          gatewayPaymentId = mpData.id;
          checkoutUrl = mpData.init_point || mpData.sandbox_init_point;
        } else if (requestedGateway === 'asaas' && process.env.ASAAS_API_KEY) {
          activeGateway = 'asaas';
          modoSandbox = false;
          const asaasBase =
            process.env.ASAAS_ENV === 'production'
              ? 'https://api.asaas.com/v3'
              : 'https://api-sandbox.asaas.com/v3';

          const custResp = await fetch(`${asaasBase}/customers`, {
            method: 'POST',
            headers: {
              access_token: process.env.ASAAS_API_KEY,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              name: razaoSocial,
              cpfCnpj: cnpj || undefined,
              email: email || undefined
            })
          });
          const custData = (await custResp.json()) as {
            id?: string;
            errors?: Array<{ description?: string }>;
          };
          if (!custResp.ok || !custData.id) {
            throw new Error(
              custData.errors?.[0]?.description || 'Erro ao registrar cliente no Asaas.'
            );
          }

          const dueDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
          const billingType =
            metodoPagamento === 'CARTAO'
              ? 'CREDIT_CARD'
              : metodoPagamento === 'BOLETO'
              ? 'BOLETO'
              : 'PIX';

          const payResp = await fetch(`${asaasBase}/payments`, {
            method: 'POST',
            headers: {
              access_token: process.env.ASAAS_API_KEY,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              customer: custData.id,
              billingType,
              value: planoDef.valorCiclo,
              dueDate,
              description: planoDef.titulo,
              externalReference: checkoutId
            })
          });
          const payData = (await payResp.json()) as {
            id?: string;
            invoiceUrl?: string;
            errors?: Array<{ description?: string }>;
          };
          if (!payResp.ok || !payData.id) {
            throw new Error(
              payData.errors?.[0]?.description || 'Erro ao gerar cobrança no Asaas.'
            );
          }
          gatewayPaymentId = payData.id;
          checkoutUrl = payData.invoiceUrl;
        } else {
          // Modo Sandbox local/preview até que as credenciais do gateway sejam configuradas nos Secrets
          activeGateway = 'sandbox';
          modoSandbox = true;
          gatewayPaymentId = `SBX-${checkoutId}`;
          if (metodoPagamento === 'PIX') {
            pixCopiaECola = `00020126580014BR.GOV.BCB.PIX0136TAXAUDIT-PRO-${checkoutId}5204000053039865407${planoDef.valorCiclo.toFixed(2)}5802BR5913TAXAUDIT PRO6009SAO PAULO62070503***6304ABCD`;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao iniciar checkout no gateway.';
        res.status(502).json({ sucesso: false, erro: msg });
        return;
      }

      const entry: CheckoutSessionEntry = {
        checkoutId,
        uid,
        empresaId,
        cnpj,
        razaoSocial,
        email,
        ciclo,
        valorCiclo: planoDef.valorCiclo,
        renovacaoAutomatica,
        metodoPagamento,
        gateway: activeGateway,
        modoSandbox,
        gatewayPaymentId,
        checkoutUrl,
        statusPagamento: 'PENDENTE',
        createdAtMs: Date.now()
      };
      checkoutVault.set(checkoutId, entry);

      res.json({
        sucesso: true,
        checkoutId,
        gateway: activeGateway,
        modoSandbox,
        valorCiclo: planoDef.valorCiclo,
        ciclo,
        checkoutUrl,
        gatewayPaymentId,
        pixCopiaECola
      });
    }
  );

  app.post(
    '/api/assinatura/confirmar-sandbox',
    verifyFirebaseCaller,
    (req: AuthenticatedRequest, res: Response) => {
      pruneExpiredCheckouts();
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }
      const body = req.body as { checkoutId?: unknown };
      const checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId.trim() : '';
      const session = checkoutVault.get(checkoutId);
      if (!session || session.uid !== uid) {
        res.status(404).json({ sucesso: false, erro: 'Sessão de checkout não encontrada.' });
        return;
      }
      if (!session.modoSandbox) {
        res.status(403).json({
          sucesso: false,
          erro: 'Sessões reais de gateway só são ativadas após confirmação do pagamento pelo provedor.'
        });
        return;
      }

      const inicio = new Date().toISOString().slice(0, 10);
      session.statusPagamento = 'APROVADO';
      session.dataInicioAssinatura = inicio;
      session.dataExpiracao = addMonthsIsoDate(inicio, ASSINATURA_CATALOG[session.ciclo].meses);

      res.json({
        sucesso: true,
        statusPagamento: session.statusPagamento,
        assinatura: buildAssinaturaActivationPayload(session)
      });
    }
  );

  app.get(
    '/api/assinatura/status/:checkoutId',
    verifyFirebaseCaller,
    async (req: AuthenticatedRequest, res: Response) => {
      pruneExpiredCheckouts();
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }
      const checkoutId = String(req.params.checkoutId || '').trim();
      const session = checkoutVault.get(checkoutId);
      if (!session || session.uid !== uid) {
        res.status(404).json({ sucesso: false, erro: 'Checkout não encontrado.' });
        return;
      }

      // Consulta ativa ao gateway caso o webhook ainda não tenha chegado
      if (session.statusPagamento === 'PENDENTE' && !session.modoSandbox && session.gatewayPaymentId) {
        try {
          if (session.gateway === 'stripe' && process.env.STRIPE_SECRET_KEY) {
            const resp = await fetch(
              `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(session.gatewayPaymentId)}`,
              { headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` } }
            );
            const data = (await resp.json()) as { payment_status?: string };
            if (data.payment_status === 'paid') {
              const inicio = new Date().toISOString().slice(0, 10);
              session.statusPagamento = 'APROVADO';
              session.dataInicioAssinatura = inicio;
              session.dataExpiracao = addMonthsIsoDate(inicio, ASSINATURA_CATALOG[session.ciclo].meses);
            }
          } else if (session.gateway === 'asaas' && process.env.ASAAS_API_KEY) {
            const asaasBase =
              process.env.ASAAS_ENV === 'production'
                ? 'https://api.asaas.com/v3'
                : 'https://api-sandbox.asaas.com/v3';
            const resp = await fetch(
              `${asaasBase}/payments/${encodeURIComponent(session.gatewayPaymentId)}`,
              { headers: { access_token: process.env.ASAAS_API_KEY } }
            );
            const data = (await resp.json()) as { status?: string };
            if (data.status === 'CONFIRMED' || data.status === 'RECEIVED') {
              const inicio = new Date().toISOString().slice(0, 10);
              session.statusPagamento = 'APROVADO';
              session.dataInicioAssinatura = inicio;
              session.dataExpiracao = addMonthsIsoDate(inicio, ASSINATURA_CATALOG[session.ciclo].meses);
            }
          } else if (session.gateway === 'mercadopago' && process.env.MERCADOPAGO_ACCESS_TOKEN) {
            const resp = await fetch(
              `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(session.checkoutId)}`,
              { headers: { Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}` } }
            );
            const data = (await resp.json()) as {
              results?: Array<{ id?: number | string; status?: string }>;
            };
            const paid = data.results?.find(r => r.status === 'approved');
            if (paid) {
              const inicio = new Date().toISOString().slice(0, 10);
              session.statusPagamento = 'APROVADO';
              session.dataInicioAssinatura = inicio;
              session.dataExpiracao = addMonthsIsoDate(inicio, ASSINATURA_CATALOG[session.ciclo].meses);
              if (paid.id) session.gatewayPaymentId = String(paid.id);
            }
          }
        } catch {
          // Mantém status atual em caso de indisponibilidade temporária do gateway
        }
      }

      res.json({
        sucesso: true,
        statusPagamento: session.statusPagamento,
        assinatura:
          session.statusPagamento === 'APROVADO'
            ? buildAssinaturaActivationPayload(session)
            : null
      });
    }
  );

  // 1. Registrar Certificado Digital A1 (.pfx/.p12) estritamente na memória do backend
  app.post(
    '/api/certificado/a1/registrar',
    verifyFirebaseCaller,
    (req: AuthenticatedRequest, res: Response) => {
      pruneExpiredVaultEntries();
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }

      const body = req.body as {
        nomeArquivo?: unknown;
        pfxBase64?: unknown;
        senha?: unknown;
      };

      if (
        typeof body.pfxBase64 !== 'string' ||
        body.pfxBase64.length === 0 ||
        body.pfxBase64.length > 3 * 1024 * 1024
      ) {
        res.status(400).json({
          sucesso: false,
          erro: 'Arquivo .pfx/.p12 inválido ou acima do limite permitido (máx. 2 MB).'
        });
        return;
      }

      if (typeof body.senha !== 'string' || body.senha.length === 0 || body.senha.length > 256) {
        res.status(400).json({
          sucesso: false,
          erro: 'Informe a senha do certificado digital A1.'
        });
        return;
      }

      const nomeArquivo =
        typeof body.nomeArquivo === 'string' && body.nomeArquivo.trim()
          ? body.nomeArquivo.trim()
          : 'certificado_a1.pfx';

      const pfxBuffer = Buffer.from(body.pfxBase64, 'base64');
      if (pfxBuffer.length < 64 || pfxBuffer.length > 2 * 1024 * 1024) {
        res.status(400).json({
          sucesso: false,
          erro: 'Conteúdo binário do certificado fora do tamanho esperado.'
        });
        return;
      }

      try {
        const metadata = parsePfxCertificate(pfxBuffer, body.senha, nomeArquivo);
        const existing = a1Vault.get(uid);
        if (existing) {
          existing.pfxBuffer.fill(0);
        }

        a1Vault.set(uid, {
          pfxBuffer,
          senha: body.senha,
          metadata,
          expiresAtMs: Date.now() + VAULT_TTL_MS
        });

        res.json({
          sucesso: true,
          metadata
        });
      } catch (err) {
        pfxBuffer.fill(0);
        const msg = err instanceof Error ? err.message : 'Falha ao validar certificado PKCS#12.';
        res.status(400).json({
          sucesso: false,
          erro:
            msg.toLowerCase().includes('mac') || msg.toLowerCase().includes('password')
              ? 'Senha incorreta ou arquivo .pfx/.p12 inválido.'
              : `Não foi possível ler o certificado A1: ${msg}`
        });
      }
    }
  );

  // 2. Consultar metadados públicos do Certificado A1 ativo no servidor (sem expor chave/senha)
  app.get(
    '/api/certificado/a1/status',
    verifyFirebaseCaller,
    (req: AuthenticatedRequest, res: Response) => {
      pruneExpiredVaultEntries();
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }
      const entry = a1Vault.get(uid);
      res.json({
        sucesso: true,
        configurado: Boolean(entry),
        metadata: entry?.metadata || null
      });
    }
  );

  // 3. Remover Certificado A1 da memória do servidor
  app.delete(
    '/api/certificado/a1',
    verifyFirebaseCaller,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }
      const entry = a1Vault.get(uid);
      if (entry) {
        entry.pfxBuffer.fill(0);
        a1Vault.delete(uid);
      }
      res.json({ sucesso: true });
    }
  );

  // 4. Consulta segura SEFAZ DF-e via mTLS usando o Certificado A1 mantido exclusivamente no servidor
  app.post(
    '/api/dfe/consultar',
    verifyFirebaseCaller,
    async (req: AuthenticatedRequest, res: Response) => {
      pruneExpiredVaultEntries();
      const uid = req.authUid;
      if (!uid) {
        res.status(401).json({ sucesso: false, erro: 'Usuário não autenticado.' });
        return;
      }

      const entry = a1Vault.get(uid);
      if (!entry) {
        res.status(412).json({
          sucesso: false,
          erro: 'Nenhum Certificado Digital A1 ativo no cofre de memória do servidor. Carregue o arquivo .pfx primeiro ou utilize a Importação Assistida.'
        });
        return;
      }

      if (entry.metadata.status === 'EXPIRADO') {
        res.status(400).json({
          sucesso: false,
          erro: 'O Certificado Digital A1 carregado está expirado.'
        });
        return;
      }

      const body = req.body as {
        cnpj?: unknown;
        uf?: unknown;
        ambiente?: unknown;
        ultimoNsu?: unknown;
      };

      const cnpjLimpo = typeof body.cnpj === 'string' ? body.cnpj.replace(/\D/g, '') : '';
      const uf = typeof body.uf === 'string' ? body.uf.trim().toUpperCase() : 'SP';
      const cUf = UF_TO_CUF[uf] || '35';
      const ambiente: '1' | '2' = body.ambiente === '1' ? '1' : '2';
      const ultimoNsu = typeof body.ultimoNsu === 'string' ? body.ultimoNsu : '000000000000000';

      if (cnpjLimpo.length !== 14) {
        res.status(400).json({
          sucesso: false,
          erro: 'CNPJ inválido para consulta DF-e (deve conter 14 dígitos).'
        });
        return;
      }

      const resultado = await executarDistribuicaoDfeMtls({
        pfxBuffer: entry.pfxBuffer,
        senha: entry.senha,
        cnpjLimpo,
        cUf,
        ambiente,
        ultimoNsu
      });

      res.json({
        sucesso: true,
        ...resultado
      });
    }
  );

  // Vite dev middleware ou arquivos estáticos em produção
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        return next();
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor Express + Vite ativo na porta ${PORT}`);
  });
}

void startServer();
