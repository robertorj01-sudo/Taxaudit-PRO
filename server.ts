import express from 'express';
import type { Request, Response, NextFunction } from 'express';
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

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
