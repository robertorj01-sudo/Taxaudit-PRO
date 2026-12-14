import {
  DocumentoFiscal,
  DocumentoFiscalNormalizado,
  Empresa,
  ItemConciliacaoFiscal,
  LoteConciliacaoFiscal,
  RegimeTributario
} from '../types/fiscal';
import { XmlFiscalParser } from './xmlParser';

const TOLERANCIA_CENTAVOS = 0.05;

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function limparCnpj(valor: string | undefined): string {
  return (valor || '').replace(/\D/g, '').slice(0, 14);
}

export function obterAliquotasReformaPorAno(
  anoReforma: number,
  ibsCustom?: number,
  cbsCustom?: number
): { aliquotaIbs: number; aliquotaCbs: number } {
  if (anoReforma <= 2026) {
    return { aliquotaIbs: 0.1, aliquotaCbs: 0.9 };
  }
  if (anoReforma <= 2028) {
    return {
      aliquotaIbs: 0.1,
      aliquotaCbs: typeof cbsCustom === 'number' && cbsCustom > 0 ? cbsCustom : 8.8
    };
  }
  return {
    aliquotaIbs: typeof ibsCustom === 'number' && ibsCustom > 0 ? ibsCustom : 17.7,
    aliquotaCbs: typeof cbsCustom === 'number' && cbsCustom > 0 ? cbsCustom : 8.8
  };
}

export function normalizarDocumentoParaConciliacao(
  doc: DocumentoFiscal,
  origem: 'ERP_INTERNO' | 'BASE_OFICIAL',
  anoReforma: number,
  ibsPadrao?: number,
  cbsPadrao?: number
): DocumentoFiscalNormalizado {
  const firstItem = doc.itens?.[0];
  const baseCalculo =
    doc.itens?.reduce((acc, it) => acc + (it.impostos?.icmsBaseCalculo || it.vProd || 0), 0) ||
    doc.valorProdutos ||
    doc.valorTotalDocumento ||
    0;

  const { aliquotaIbs, aliquotaCbs } = obterAliquotasReformaPorAno(anoReforma, ibsPadrao, cbsPadrao);
  const ibsCalculado =
    doc.totalIbs && doc.totalIbs > 0 ? doc.totalIbs : round2((baseCalculo * aliquotaIbs) / 100);
  const cbsCalculado =
    doc.totalCbs && doc.totalCbs > 0 ? doc.totalCbs : round2((baseCalculo * aliquotaCbs) / 100);

  return {
    chaveAcesso: (doc.chaveAcesso || '').replace(/\D/g, '').slice(0, 60),
    numero: (doc.numero || '0').slice(0, 30),
    serie: (doc.serie || '1').slice(0, 20),
    tipoDocumento: (doc.tipoDocumento || 'NFE').slice(0, 20),
    dataEmissao: (doc.dataEmissao || '').slice(0, 30),
    emitenteCnpj: limparCnpj(doc.emitente?.cnpjCpf),
    emitenteRazao: (doc.emitente?.razaoSocial || 'Emitente').slice(0, 200),
    destinatarioCnpj: limparCnpj(doc.destinatario?.cnpjCpf),
    cfop: (firstItem?.cfop || '5102').slice(0, 10),
    cst: (firstItem?.impostos?.icmsCst || '00').slice(0, 10),
    valorTotal: round2(doc.valorTotalDocumento || 0),
    baseCalculo: round2(baseCalculo),
    icms: round2(doc.totalIcms || 0),
    ipi: round2(doc.totalIpi || 0),
    pis: round2(doc.totalPis || 0),
    cofins: round2(doc.totalCofins || 0),
    ibs: round2(ibsCalculado),
    cbs: round2(cbsCalculado),
    origem
  };
}

function parseBrNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim().replace(/[R$\s]/g, '');
  if (!trimmed) return 0;
  // Detecta padrão brasileiro 1.234,56
  if (trimmed.includes(',') && (!trimmed.includes('.') || trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.'))) {
    const normalized = trimmed.replace(/\./g, '').replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? round2(num) : 0;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? round2(num) : 0;
}

function formatSpedDate(ddmmaaaa: string | undefined): string {
  const digits = (ddmmaaaa || '').replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(4, 8)}-${digits.slice(2, 4)}-${digits.slice(0, 2)}`;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Lê registros |C100|, |C170|, |D100| e |A100| de arquivos SPED EFD ICMS/IPI ou EFD-Contribuições
 */
export function parseSpedParaBaseOficial(
  conteudo: string,
  cnpjPadrao: string,
  anoReforma: number,
  ibsPadrao?: number,
  cbsPadrao?: number
): DocumentoFiscalNormalizado[] {
  const lines = conteudo.split(/\r?\n/);
  const { aliquotaIbs, aliquotaCbs } = obterAliquotasReformaPorAno(anoReforma, ibsPadrao, cbsPadrao);
  const resultados: DocumentoFiscalNormalizado[] = [];
  let ultimoDoc: DocumentoFiscalNormalizado | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('|')) continue;
    const cols = line.split('|');
    const reg = cols[1];

    if (reg === 'C100') {
      const indOper = cols[2]; // 0 = Entrada, 1 = Saída
      const modelo = cols[5] || '55';
      const serie = cols[7] || '1';
      const numero = cols[8] || '0';
      const chaveAcesso = (cols[9] || '').replace(/\D/g, '');
      const dataEmissao = formatSpedDate(cols[10]);
      const valorTotal = parseBrNumber(cols[12]);
      const baseCalculo = parseBrNumber(cols[21]) || valorTotal;
      const icms = parseBrNumber(cols[22]);
      const ipi = parseBrNumber(cols[25]);
      const pis = parseBrNumber(cols[26]);
      const cofins = parseBrNumber(cols[27]);

      ultimoDoc = {
        chaveAcesso,
        numero,
        serie,
        tipoDocumento: modelo === '65' ? 'NFCE' : 'NFE',
        dataEmissao,
        emitenteCnpj: indOper === '1' ? limparCnpj(cnpjPadrao) : '',
        emitenteRazao: `SPED EFD Reg. C100 (${cols[4] || 'Part.'})`,
        destinatarioCnpj: indOper === '0' ? limparCnpj(cnpjPadrao) : '',
        cfop: indOper === '0' ? '1102' : '5102',
        cst: '00',
        valorTotal,
        baseCalculo,
        icms,
        ipi,
        pis,
        cofins,
        ibs: round2((baseCalculo * aliquotaIbs) / 100),
        cbs: round2((baseCalculo * aliquotaCbs) / 100),
        origem: 'BASE_OFICIAL'
      };
      resultados.push(ultimoDoc);
    } else if (reg === 'C170' && ultimoDoc) {
      if (cols[10]) ultimoDoc.cst = cols[10].slice(0, 10);
      if (cols[11]) ultimoDoc.cfop = cols[11].slice(0, 10);
    } else if (reg === 'D100') {
      const serie = cols[7] || '1';
      const numero = cols[9] || '0';
      const chaveAcesso = (cols[10] || '').replace(/\D/g, '');
      const dataEmissao = formatSpedDate(cols[11]);
      const valorTotal = parseBrNumber(cols[15]);
      const baseCalculo = parseBrNumber(cols[19]) || valorTotal;
      const icms = parseBrNumber(cols[20]);

      ultimoDoc = {
        chaveAcesso,
        numero,
        serie,
        tipoDocumento: 'CTE',
        dataEmissao,
        emitenteCnpj: limparCnpj(cnpjPadrao),
        emitenteRazao: 'SPED EFD Reg. D100 (CT-e)',
        destinatarioCnpj: '',
        cfop: '1353',
        cst: '00',
        valorTotal,
        baseCalculo,
        icms,
        ipi: 0,
        pis: 0,
        cofins: 0,
        ibs: round2((baseCalculo * aliquotaIbs) / 100),
        cbs: round2((baseCalculo * aliquotaCbs) / 100),
        origem: 'BASE_OFICIAL'
      };
      resultados.push(ultimoDoc);
    }
  }

  return resultados;
}

/**
 * Lê relatórios CSV/TSV exportados do Portal Receita Federal / e-CAC / Emissor / Planilha Fiscal
 */
export function parseCsvParaBaseOficial(
  conteudo: string,
  anoReforma: number,
  ibsPadrao?: number,
  cbsPadrao?: number
): DocumentoFiscalNormalizado[] {
  const lines = conteudo
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headers = lines[0]
    .split(delimiter)
    .map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());

  const findIdx = (patterns: string[]) =>
    headers.findIndex(h => patterns.some(p => h.includes(p)));

  const idxChave = findIdx(['chave']);
  const idxNumero = findIdx(['numero', 'nfe', 'nota']);
  const idxSerie = findIdx(['serie']);
  const idxData = findIdx(['data', 'emissao']);
  const idxEmitCnpj = findIdx(['emit', 'cnpj_emit']);
  const idxDestCnpj = findIdx(['dest', 'cnpj_dest']);
  const idxRazao = findIdx(['razao', 'nome', 'fornecedor', 'emitente']);
  const idxCfop = findIdx(['cfop']);
  const idxCst = findIdx(['cst', 'csosn']);
  const idxTotal = findIdx(['total', 'valor_nota', 'vnf']);
  const idxBase = findIdx(['base', 'vbc']);
  const idxIcms = findIdx(['icms']);
  const idxIpi = findIdx(['ipi']);
  const idxPis = findIdx(['pis']);
  const idxCofins = findIdx(['cofins']);
  const idxIbs = findIdx(['ibs']);
  const idxCbs = findIdx(['cbs']);

  const { aliquotaIbs, aliquotaCbs } = obterAliquotasReformaPorAno(anoReforma, ibsPadrao, cbsPadrao);
  const resultados: DocumentoFiscalNormalizado[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delimiter).map(c => c.replace(/^"|"$/g, '').trim());
    const valorTotal = parseBrNumber(idxTotal >= 0 ? cols[idxTotal] : undefined);
    const baseCalculo = parseBrNumber(idxBase >= 0 ? cols[idxBase] : undefined) || valorTotal;
    const chaveAcesso = (idxChave >= 0 ? cols[idxChave] : '').replace(/\D/g, '');
    const numero = (idxNumero >= 0 ? cols[idxNumero] : '') || (chaveAcesso ? chaveAcesso.slice(25, 34) : String(i));

    const ibsParsed = idxIbs >= 0 ? parseBrNumber(cols[idxIbs]) : round2((baseCalculo * aliquotaIbs) / 100);
    const cbsParsed = idxCbs >= 0 ? parseBrNumber(cols[idxCbs]) : round2((baseCalculo * aliquotaCbs) / 100);

    resultados.push({
      chaveAcesso,
      numero,
      serie: idxSerie >= 0 && cols[idxSerie] ? cols[idxSerie] : '1',
      tipoDocumento: 'NFE',
      dataEmissao: idxData >= 0 && cols[idxData] ? cols[idxData].slice(0, 30) : new Date().toISOString().slice(0, 10),
      emitenteCnpj: limparCnpj(idxEmitCnpj >= 0 ? cols[idxEmitCnpj] : ''),
      emitenteRazao: (idxRazao >= 0 && cols[idxRazao] ? cols[idxRazao] : 'Relatório Oficial CSV').slice(0, 200),
      destinatarioCnpj: limparCnpj(idxDestCnpj >= 0 ? cols[idxDestCnpj] : ''),
      cfop: (idxCfop >= 0 && cols[idxCfop] ? cols[idxCfop] : '5102').slice(0, 10),
      cst: (idxCst >= 0 && cols[idxCst] ? cols[idxCst] : '00').slice(0, 10),
      valorTotal,
      baseCalculo,
      icms: parseBrNumber(idxIcms >= 0 ? cols[idxIcms] : undefined),
      ipi: parseBrNumber(idxIpi >= 0 ? cols[idxIpi] : undefined),
      pis: parseBrNumber(idxPis >= 0 ? cols[idxPis] : undefined),
      cofins: parseBrNumber(idxCofins >= 0 ? cols[idxCofins] : undefined),
      ibs: ibsParsed,
      cbs: cbsParsed,
      origem: 'BASE_OFICIAL'
    });
  }

  return resultados;
}

export async function importarArquivosBaseOficial(
  files: FileList | File[],
  empresa: Empresa,
  anoReforma: number
): Promise<{ registros: DocumentoFiscalNormalizado[]; fontes: string[] }> {
  const registros: DocumentoFiscalNormalizado[] = [];
  const fontes: string[] = [];
  const fileArray = Array.from(files);

  for (const file of fileArray) {
    if (file.size > 10 * 1024 * 1024) {
      throw new Error(`O arquivo "${file.name}" excede o limite de 10 MB.`);
    }
    const text = await file.text();
    const lowerName = file.name.toLowerCase();

    if (lowerName.endsWith('.xml') || text.trimStart().startsWith('<')) {
      const parsed = XmlFiscalParser.parseNFeXml(text);
      registros.push(
        normalizarDocumentoParaConciliacao(
          parsed,
          'BASE_OFICIAL',
          anoReforma,
          empresa.aliquotaIbsPadrao,
          empresa.aliquotaCbsPadrao
        )
      );
      fontes.push(`XML (${file.name})`);
    } else if (lowerName.endsWith('.txt') || text.includes('|0000|')) {
      const spedDocs = parseSpedParaBaseOficial(
        text,
        empresa.cnpj,
        anoReforma,
        empresa.aliquotaIbsPadrao,
        empresa.aliquotaCbsPadrao
      );
      registros.push(...spedDocs);
      fontes.push(`SPED EFD (${file.name})`);
    } else if (lowerName.endsWith('.csv') || text.includes(';') || text.includes(',')) {
      const csvDocs = parseCsvParaBaseOficial(
        text,
        anoReforma,
        empresa.aliquotaIbsPadrao,
        empresa.aliquotaCbsPadrao
      );
      registros.push(...csvDocs);
      fontes.push(`CSV/e-CAC (${file.name})`);
    } else if (lowerName.endsWith('.json')) {
      const jsonParsed = JSON.parse(text);
      const arr = Array.isArray(jsonParsed) ? jsonParsed : Array.isArray(jsonParsed.documentos) ? jsonParsed.documentos : [];
      for (const item of arr) {
        if (item && typeof item === 'object') {
          registros.push(
            normalizarDocumentoParaConciliacao(
              item as DocumentoFiscal,
              'BASE_OFICIAL',
              anoReforma,
              empresa.aliquotaIbsPadrao,
              empresa.aliquotaCbsPadrao
            )
          );
        }
      }
      fontes.push(`JSON (${file.name})`);
    }
  }

  return { registros, fontes };
}

function buildMatchKey(doc: DocumentoFiscalNormalizado): string {
  if (doc.chaveAcesso && doc.chaveAcesso.length >= 20) {
    return `CHAVE:${doc.chaveAcesso}`;
  }
  return `NUM:${doc.emitenteCnpj || '0'}:${doc.numero}:${doc.serie}`;
}

export function executarConciliacaoFiscal(params: {
  empresa: Empresa;
  competencia: string;
  competenciaFiltro?: string;
  regimeTributario: RegimeTributario;
  anoReforma: number;
  fonteOficial: string;
  documentosInternos: DocumentoFiscal[];
  documentosOficiais: DocumentoFiscalNormalizado[];
}): { lote: LoteConciliacaoFiscal; itens: ItemConciliacaoFiscal[] } {
  const {
    empresa,
    competencia,
    competenciaFiltro,
    regimeTributario,
    anoReforma,
    fonteOficial,
    documentosInternos,
    documentosOficiais
  } = params;

  const filtroPeriodo = competenciaFiltro !== undefined ? competenciaFiltro : competencia;

  // Filtra documentos internos pela competência YYYY-MM quando informada
  const internosFiltrados = documentosInternos
    .filter(d => !filtroPeriodo || (d.dataEmissao || '').slice(0, 7) === filtroPeriodo)
    .map(d =>
      normalizarDocumentoParaConciliacao(
        d,
        'ERP_INTERNO',
        anoReforma,
        empresa.aliquotaIbsPadrao,
        empresa.aliquotaCbsPadrao
      )
    );

  const oficiaisFiltrados = documentosOficiais.filter(
    d => !filtroPeriodo || !d.dataEmissao || d.dataEmissao.slice(0, 7) === filtroPeriodo
  );

  const mapaInternos = new Map<string, DocumentoFiscalNormalizado>();
  for (const doc of internosFiltrados) {
    mapaInternos.set(buildMatchKey(doc), doc);
  }

  const mapaOficiais = new Map<string, DocumentoFiscalNormalizado>();
  for (const doc of oficiaisFiltrados) {
    mapaOficiais.set(buildMatchKey(doc), doc);
  }

  const todasChaves = new Set<string>([...mapaInternos.keys(), ...mapaOficiais.keys()]);
  const itens: ItemConciliacaoFiscal[] = [];

  let idx = 1;
  for (const key of todasChaves) {
    const intDoc = mapaInternos.get(key);
    const ofiDoc = mapaOficiais.get(key);
    const id = `ITEM-${String(idx++).padStart(4, '0')}`;

    if (intDoc && ofiDoc) {
      const divergencias: string[] = [];
      const diffTotal = round2(intDoc.valorTotal - ofiDoc.valorTotal);

      if (Math.abs(diffTotal) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`Valor total diverge em R$ ${diffTotal.toFixed(2)}`);
      }
      if (Math.abs(intDoc.baseCalculo - ofiDoc.baseCalculo) > TOLERANCIA_CENTAVOS) {
        divergencias.push(
          `Base de cálculo: ERP ${intDoc.baseCalculo.toFixed(2)} vs Oficial ${ofiDoc.baseCalculo.toFixed(2)}`
        );
      }
      if (Math.abs(intDoc.icms - ofiDoc.icms) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`ICMS: ERP ${intDoc.icms.toFixed(2)} vs Oficial ${ofiDoc.icms.toFixed(2)}`);
      }
      if (Math.abs(intDoc.ipi - ofiDoc.ipi) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`IPI: ERP ${intDoc.ipi.toFixed(2)} vs Oficial ${ofiDoc.ipi.toFixed(2)}`);
      }
      if (Math.abs(intDoc.pis - ofiDoc.pis) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`PIS: ERP ${intDoc.pis.toFixed(2)} vs Oficial ${ofiDoc.pis.toFixed(2)}`);
      }
      if (Math.abs(intDoc.cofins - ofiDoc.cofins) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`COFINS: ERP ${intDoc.cofins.toFixed(2)} vs Oficial ${ofiDoc.cofins.toFixed(2)}`);
      }
      if (Math.abs(intDoc.ibs - ofiDoc.ibs) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`IBS (LC 214): ERP ${intDoc.ibs.toFixed(2)} vs Oficial ${ofiDoc.ibs.toFixed(2)}`);
      }
      if (Math.abs(intDoc.cbs - ofiDoc.cbs) > TOLERANCIA_CENTAVOS) {
        divergencias.push(`CBS (LC 214): ERP ${intDoc.cbs.toFixed(2)} vs Oficial ${ofiDoc.cbs.toFixed(2)}`);
      }
      if (intDoc.cfop && ofiDoc.cfop && intDoc.cfop !== ofiDoc.cfop) {
        divergencias.push(`CFOP divergente: ERP ${intDoc.cfop} vs Oficial ${ofiDoc.cfop}`);
      }
      if (intDoc.cst && ofiDoc.cst && intDoc.cst !== ofiDoc.cst) {
        divergencias.push(`CST/CSOSN divergente: ERP ${intDoc.cst} vs Oficial ${ofiDoc.cst}`);
      }

      itens.push({
        id,
        chaveAcesso: intDoc.chaveAcesso || ofiDoc.chaveAcesso,
        numero: intDoc.numero || ofiDoc.numero,
        serie: intDoc.serie || ofiDoc.serie,
        tipoDocumento: intDoc.tipoDocumento || ofiDoc.tipoDocumento,
        dataEmissao: intDoc.dataEmissao || ofiDoc.dataEmissao,
        emitenteCnpj: intDoc.emitenteCnpj || ofiDoc.emitenteCnpj,
        emitenteRazao: intDoc.emitenteRazao || ofiDoc.emitenteRazao,
        destinatarioCnpj: intDoc.destinatarioCnpj || ofiDoc.destinatarioCnpj,
        cfopInterno: intDoc.cfop,
        cfopOficial: ofiDoc.cfop,
        cstInterno: intDoc.cst,
        cstOficial: ofiDoc.cst,
        statusConciliacao: divergencias.length === 0 ? 'CONCILIADO' : 'DIVERGENCIA_VALOR_ALIQUOTA',
        valorTotalInterno: intDoc.valorTotal,
        valorTotalOficial: ofiDoc.valorTotal,
        diferencaTotal: diffTotal,
        baseCalculoInterna: intDoc.baseCalculo,
        baseCalculoOficial: ofiDoc.baseCalculo,
        icmsInterno: intDoc.icms,
        icmsOficial: ofiDoc.icms,
        ipiInterno: intDoc.ipi,
        ipiOficial: ofiDoc.ipi,
        pisInterno: intDoc.pis,
        pisOficial: ofiDoc.pis,
        cofinsInterno: intDoc.cofins,
        cofinsOficial: ofiDoc.cofins,
        ibsInterno: intDoc.ibs,
        ibsOficial: ofiDoc.ibs,
        cbsInterno: intDoc.cbs,
        cbsOficial: ofiDoc.cbs,
        divergencias: divergencias.slice(0, 15)
      });
    } else if (intDoc) {
      itens.push({
        id,
        chaveAcesso: intDoc.chaveAcesso,
        numero: intDoc.numero,
        serie: intDoc.serie,
        tipoDocumento: intDoc.tipoDocumento,
        dataEmissao: intDoc.dataEmissao,
        emitenteCnpj: intDoc.emitenteCnpj,
        emitenteRazao: intDoc.emitenteRazao,
        destinatarioCnpj: intDoc.destinatarioCnpj,
        cfopInterno: intDoc.cfop,
        cfopOficial: '',
        cstInterno: intDoc.cst,
        cstOficial: '',
        statusConciliacao: 'SO_BASE_INTERNA',
        valorTotalInterno: intDoc.valorTotal,
        valorTotalOficial: 0,
        diferencaTotal: intDoc.valorTotal,
        baseCalculoInterna: intDoc.baseCalculo,
        baseCalculoOficial: 0,
        icmsInterno: intDoc.icms,
        icmsOficial: 0,
        ipiInterno: intDoc.ipi,
        ipiOficial: 0,
        pisInterno: intDoc.pis,
        pisOficial: 0,
        cofinsInterno: intDoc.cofins,
        cofinsOficial: 0,
        ibsInterno: intDoc.ibs,
        ibsOficial: 0,
        cbsInterno: intDoc.cbs,
        cbsOficial: 0,
        divergencias: ['Documento lançado no ERP interno, mas ausente na base oficial importada.']
      });
    } else if (ofiDoc) {
      itens.push({
        id,
        chaveAcesso: ofiDoc.chaveAcesso,
        numero: ofiDoc.numero,
        serie: ofiDoc.serie,
        tipoDocumento: ofiDoc.tipoDocumento,
        dataEmissao: ofiDoc.dataEmissao,
        emitenteCnpj: ofiDoc.emitenteCnpj,
        emitenteRazao: ofiDoc.emitenteRazao,
        destinatarioCnpj: ofiDoc.destinatarioCnpj,
        cfopInterno: '',
        cfopOficial: ofiDoc.cfop,
        cstInterno: '',
        cstOficial: ofiDoc.cst,
        statusConciliacao: 'SO_BASE_OFICIAL',
        valorTotalInterno: 0,
        valorTotalOficial: ofiDoc.valorTotal,
        diferencaTotal: round2(-ofiDoc.valorTotal),
        baseCalculoInterna: 0,
        baseCalculoOficial: ofiDoc.baseCalculo,
        icmsInterno: 0,
        icmsOficial: ofiDoc.icms,
        ipiInterno: 0,
        ipiOficial: ofiDoc.ipi,
        pisInterno: 0,
        pisOficial: ofiDoc.pis,
        cofinsInterno: 0,
        cofinsOficial: ofiDoc.cofins,
        ibsInterno: 0,
        ibsOficial: ofiDoc.ibs,
        cbsInterno: 0,
        cbsOficial: ofiDoc.cbs,
        divergencias: ['Documento localizado na base oficial, porém ainda não escriturado no ERP.']
      });
    }
  }

  const totalInterno = round2(itens.reduce((s, i) => s + i.valorTotalInterno, 0));
  const totalOficial = round2(itens.reduce((s, i) => s + i.valorTotalOficial, 0));
  const totalIcmsInterno = round2(itens.reduce((s, i) => s + i.icmsInterno, 0));
  const totalIcmsOficial = round2(itens.reduce((s, i) => s + i.icmsOficial, 0));
  const totalIbsInterno = round2(itens.reduce((s, i) => s + i.ibsInterno, 0));
  const totalIbsOficial = round2(itens.reduce((s, i) => s + i.ibsOficial, 0));
  const totalCbsInterno = round2(itens.reduce((s, i) => s + i.cbsInterno, 0));
  const totalCbsOficial = round2(itens.reduce((s, i) => s + i.cbsOficial, 0));

  const lote: LoteConciliacaoFiscal = {
    id: `LOTE-${competencia.replace(/[^0-9]/g, '')}-${Date.now()}`,
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    competencia,
    regimeTributario,
    anoReforma,
    fonteOficial: fonteOficial.slice(0, 120),
    totalInterno,
    totalOficial,
    diferencaValor: round2(totalInterno - totalOficial),
    totalIcmsInterno,
    totalIcmsOficial,
    totalIbsInterno,
    totalIbsOficial,
    totalCbsInterno,
    totalCbsOficial,
    qtdConciliados: itens.filter(i => i.statusConciliacao === 'CONCILIADO').length,
    qtdDivergentes: itens.filter(i => i.statusConciliacao === 'DIVERGENCIA_VALOR_ALIQUOTA').length,
    qtdSoInterna: itens.filter(i => i.statusConciliacao === 'SO_BASE_INTERNA').length,
    qtdSoOficial: itens.filter(i => i.statusConciliacao === 'SO_BASE_OFICIAL').length,
    dataCriacao: new Date().toISOString()
  };

  return { lote, itens };
}

function sanitizeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const escaped = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${escaped.replace(/"/g, '""')}"`;
}

export function exportarConciliacaoCsv(
  lote: LoteConciliacaoFiscal,
  itens: ItemConciliacaoFiscal[]
): void {
  const headers = [
    'Status Conciliação',
    'Tipo',
    'Número',
    'Série',
    'Chave de Acesso',
    'Emissão',
    'Emitente',
    'CNPJ Emitente',
    'CFOP Interno',
    'CFOP Oficial',
    'CST Interno',
    'CST Oficial',
    'Valor Interno (R$)',
    'Valor Oficial (R$)',
    'Diferença (R$)',
    'ICMS Interno',
    'ICMS Oficial',
    'IPI Interno',
    'IPI Oficial',
    'PIS Interno',
    'PIS Oficial',
    'COFINS Interno',
    'COFINS Oficial',
    'IBS Interno (LC 214)',
    'IBS Oficial (LC 214)',
    'CBS Interno (LC 214)',
    'CBS Oficial (LC 214)',
    'Divergências Identificadas'
  ];

  const rows = itens.map(item =>
    [
      item.statusConciliacao,
      item.tipoDocumento,
      item.numero,
      item.serie,
      item.chaveAcesso,
      item.dataEmissao,
      item.emitenteRazao,
      item.emitenteCnpj,
      item.cfopInterno,
      item.cfopOficial,
      item.cstInterno,
      item.cstOficial,
      item.valorTotalInterno.toFixed(2),
      item.valorTotalOficial.toFixed(2),
      item.diferencaTotal.toFixed(2),
      item.icmsInterno.toFixed(2),
      item.icmsOficial.toFixed(2),
      item.ipiInterno.toFixed(2),
      item.ipiOficial.toFixed(2),
      item.pisInterno.toFixed(2),
      item.pisOficial.toFixed(2),
      item.cofinsInterno.toFixed(2),
      item.cofinsOficial.toFixed(2),
      item.ibsInterno.toFixed(2),
      item.ibsOficial.toFixed(2),
      item.cbsInterno.toFixed(2),
      item.cbsOficial.toFixed(2),
      item.divergencias.join(' | ')
    ]
      .map(sanitizeCsvCell)
      .join(';')
  );

  const csvContent = '\uFEFF' + [headers.map(sanitizeCsvCell).join(';'), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CONCILIACAO_FISCAL_${lote.competencia}_${lote.cnpj.replace(/\D/g, '')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
