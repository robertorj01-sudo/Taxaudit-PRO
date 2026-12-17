import {
  CicloAssinatura,
  Empresa,
  GatewayPagamento,
  LicencaComercial,
  StatusAssinatura
} from '../types/fiscal';

export interface PlanoCicloInfo {
  ciclo: CicloAssinatura;
  titulo: string;
  meses: number;
  subtitulo: string;
  badge?: string;
  destaque?: boolean;
  precoMensalEquivalente: number;
  valorCiclo: number;
  descontoPercentual: number;
  economiaReais: number;
  cobrancaDescricao: string;
  cta: string;
  idealPara: string;
}

export const PRECO_MENSAL_BASE_PRO = 149;

export const PLANOS_TAXAUDIT_PRO: PlanoCicloInfo[] = [
  {
    ciclo: 'mensal',
    titulo: 'Mensal',
    meses: 1,
    subtitulo: 'Sem fidelidade · Cancele quando quiser',
    precoMensalEquivalente: 149,
    valorCiclo: 149,
    descontoPercentual: 0,
    economiaReais: 0,
    cobrancaDescricao: 'R$ 149,00 cobrados todo mês',
    cta: 'Assinar Mensal',
    idealPara: 'Testar em produção ou atender fechamentos pontuais'
  },
  {
    ciclo: 'semestral',
    titulo: 'Semestral',
    meses: 6,
    subtitulo: 'Desconto moderado para o semestre fiscal',
    badge: 'Economize 13%',
    precoMensalEquivalente: 129,
    valorCiclo: 774,
    descontoPercentual: 13.4,
    economiaReais: 120,
    cobrancaDescricao: 'R$ 774,00 cobrados a cada 6 meses',
    cta: 'Assinar Semestral',
    idealPara: 'Equilíbrio de caixa sem compromisso anual'
  },
  {
    ciclo: 'anual',
    titulo: 'Anual',
    meses: 12,
    subtitulo: 'Melhor equilíbrio custo-benefício para operação contínua',
    badge: 'Mais vantajoso',
    destaque: true,
    precoMensalEquivalente: 114,
    valorCiclo: 1368,
    descontoPercentual: 23.5,
    economiaReais: 420,
    cobrancaDescricao: 'R$ 1.368,00 cobrados anualmente',
    cta: 'Escolher Plano Anual',
    idealPara: 'Empresas com escrituração mensal, SPED e Reforma IBS/CBS'
  },
  {
    ciclo: 'bienal',
    titulo: 'Bienal (24 meses)',
    meses: 24,
    subtitulo: 'Maior desconto para escritórios contábeis e grupos',
    badge: '34% OFF · Maior economia',
    precoMensalEquivalente: 99,
    valorCiclo: 2376,
    descontoPercentual: 33.6,
    economiaReais: 1200,
    cobrancaDescricao: 'R$ 2.376,00 cobrados a cada 24 meses',
    cta: 'Assinar Bienal (24m)',
    idealPara: 'Fidelização com menor custo mensal do TaxAudit PRO'
  }
];

export const COMPARATIVO_RECURSOS_PRO: Array<{
  recurso: string;
  mensal: string;
  semestral: string;
  anual: string;
  bienal: string;
}> = [
  {
    recurso: 'Importação e Auditoria de XMLs (NF-e, CT-e, NF3e, NFCom, NFS-e)',
    mensal: 'Ilimitado',
    semestral: 'Ilimitado',
    anual: 'Ilimitado',
    bienal: 'Ilimitado'
  },
  {
    recurso: 'Conciliação ERP em 2 Camadas + Reforma Tributária (IBS/CBS LC 214)',
    mensal: 'Incluso',
    semestral: 'Incluso',
    anual: 'Incluso',
    bienal: 'Incluso'
  },
  {
    recurso: 'Cofre Seguro no Backend para Certificado A1 (.pfx) & DF-e SEFAZ',
    mensal: 'Incluso',
    semestral: 'Incluso',
    anual: 'Incluso',
    bienal: 'Incluso'
  },
  {
    recurso: 'Geração de SPED EFD ICMS/IPI e Integração TOTVS Protheus',
    mensal: 'Incluso',
    semestral: 'Incluso',
    anual: 'Incluso',
    bienal: 'Incluso'
  },
  {
    recurso: 'Empresas / CNPJs Gerenciados no Firebase',
    mensal: 'Até 3 CNPJs',
    semestral: 'Até 5 CNPJs',
    anual: 'Até 15 CNPJs',
    bienal: 'Ilimitado'
  },
  {
    recurso: 'Suporte Técnico Fiscal & Atualizações Legais',
    mensal: 'Padrão (48h úteis)',
    semestral: 'Prioritário (24h)',
    anual: 'Prioritário (12h)',
    bienal: 'Dedicado + Onboarding'
  },
  {
    recurso: 'Garantia de Reembolso Integral (CDC Art. 49)',
    mensal: '7 dias',
    semestral: '7 dias',
    anual: '7 dias',
    bienal: '7 dias'
  }
];

export interface EstadoAcessoAssinatura {
  plano: 'TAXAUDIT_PRO';
  ciclo: CicloAssinatura;
  statusOriginal: StatusAssinatura;
  statusEfetivo: StatusAssinatura;
  dataInicio: string;
  dataExpiracao: string;
  diasRestantes: number;
  acessoProLiberado: boolean;
  renovacaoAutomatica: boolean;
  gatewayPagamento: GatewayPagamento;
  valorCiclo: number;
  expiraEmBreve: boolean;
}

export function obterPlanoPorCiclo(ciclo: CicloAssinatura): PlanoCicloInfo {
  return PLANOS_TAXAUDIT_PRO.find(p => p.ciclo === ciclo) || PLANOS_TAXAUDIT_PRO[2];
}

export function calcularDataExpiracao(dataBaseIso: string, ciclo: CicloAssinatura): string {
  const plano = obterPlanoPorCiclo(ciclo);
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dataBaseIso)
    ? new Date(`${dataBaseIso}T12:00:00Z`)
    : new Date();
  base.setUTCMonth(base.getUTCMonth() + plano.meses);
  return base.toISOString().slice(0, 10);
}

export function calcularDiasRestantes(dataExpiracaoIso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataExpiracaoIso)) return 0;
  const hojeIso = new Date().toISOString().slice(0, 10);
  const hojeMs = new Date(`${hojeIso}T00:00:00Z`).getTime();
  const expMs = new Date(`${dataExpiracaoIso}T00:00:00Z`).getTime();
  return Math.ceil((expMs - hojeMs) / (1000 * 60 * 60 * 24));
}

export function avaliarAcessoAssinatura(
  empresa: Empresa,
  licenca: LicencaComercial
): EstadoAcessoAssinatura {
  const ciclo: CicloAssinatura = empresa.ciclo || licenca.ciclo || 'anual';
  const planoInfo = obterPlanoPorCiclo(ciclo);
  const statusOriginal: StatusAssinatura = empresa.status || licenca.status || 'ativo';
  const hojeIso = new Date().toISOString().slice(0, 10);
  const dataInicio = empresa.dataInicioAssinatura || licenca.dataAtivacao || hojeIso;
  const dataExpiracao =
    empresa.dataExpiracao || licenca.dataExpiracao || calcularDataExpiracao(dataInicio, ciclo);
  const diasRestantes = calcularDiasRestantes(dataExpiracao);

  let statusEfetivo: StatusAssinatura = statusOriginal;
  if (diasRestantes < 0 && statusOriginal === 'ativo') {
    statusEfetivo = 'vencido';
  }

  // Acesso liberado enquanto ativo e dentro da validade, ou cancelado antes do fim do ciclo já pago
  const acessoProLiberado =
    (statusEfetivo === 'ativo' && diasRestantes >= 0) ||
    (statusEfetivo === 'cancelado' && diasRestantes >= 0);

  return {
    plano: 'TAXAUDIT_PRO',
    ciclo,
    statusOriginal,
    statusEfetivo,
    dataInicio,
    dataExpiracao,
    diasRestantes,
    acessoProLiberado,
    renovacaoAutomatica:
      empresa.renovacaoAutomatica ?? licenca.renovacaoAutomatica ?? true,
    gatewayPagamento:
      empresa.gatewayPagamento || licenca.gatewayPagamento || 'sandbox',
    valorCiclo: empresa.valorCiclo ?? licenca.valorPago ?? planoInfo.valorCiclo,
    expiraEmBreve: acessoProLiberado && diasRestantes <= 15
  };
}

export function formatarNomeCiclo(ciclo: CicloAssinatura): string {
  switch (ciclo) {
    case 'mensal':
      return 'Mensal';
    case 'semestral':
      return 'Semestral (6 meses)';
    case 'anual':
      return 'Anual (12 meses)';
    case 'bienal':
      return 'Bienal (24 meses)';
  }
}

export function normalizarLicencaLegada(raw: unknown): LicencaComercial | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const hoje = new Date().toISOString().slice(0, 10);
  const cicloRaw = obj.ciclo;
  const ciclo: CicloAssinatura =
    cicloRaw === 'mensal' ||
    cicloRaw === 'semestral' ||
    cicloRaw === 'anual' ||
    cicloRaw === 'bienal'
      ? cicloRaw
      : 'anual';

  const statusRaw = obj.status;
  const status: StatusAssinatura =
    statusRaw === 'ativo' || statusRaw === 'vencido' || statusRaw === 'cancelado'
      ? statusRaw
      : 'ativo';

  const dataAtivacao =
    typeof obj.dataAtivacao === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dataAtivacao)
      ? obj.dataAtivacao
      : hoje;
  const dataExpiracao =
    typeof obj.dataExpiracao === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dataExpiracao)
      ? obj.dataExpiracao
      : calcularDataExpiracao(dataAtivacao, ciclo);

  const planoInfo = obterPlanoPorCiclo(ciclo);

  return {
    ativa: status !== 'vencido',
    plano: 'TAXAUDIT_PRO',
    ciclo,
    status,
    chaveLicenca:
      typeof obj.chaveLicenca === 'string' && !obj.chaveLicenca.includes('LIFETIME')
        ? obj.chaveLicenca
        : `TA-PRO-${ciclo.toUpperCase()}-${new Date().getFullYear()}`,
    empresaLicenciada: String(obj.empresaLicenciada || ''),
    cnpjLicenciado: String(obj.cnpjLicenciado || ''),
    emailTitular: String(obj.emailTitular || ''),
    dataAtivacao,
    dataExpiracao,
    validade: `Válida até ${dataExpiracao}`,
    renovacaoAutomatica:
      typeof obj.renovacaoAutomatica === 'boolean' ? obj.renovacaoAutomatica : true,
    statusPagamento:
      status === 'ativo' ? 'ATIVO' : status === 'cancelado' ? 'CANCELADO' : 'VENCIDO',
    valorPago:
      typeof obj.valorPago === 'number' && obj.valorPago !== 2490
        ? obj.valorPago
        : planoInfo.valorCiclo,
    valorMensalEquivalente: planoInfo.precoMensalEquivalente,
    formaPagamento:
      typeof obj.formaPagamento === 'string' && !obj.formaPagamento.includes('Vital')
        ? obj.formaPagamento
        : 'Assinatura Recorrente',
    gatewayPagamento:
      obj.gatewayPagamento === 'asaas' ||
      obj.gatewayPagamento === 'mercadopago' ||
      obj.gatewayPagamento === 'stripe'
        ? obj.gatewayPagamento
        : 'sandbox',
    idTransacao:
      typeof obj.idTransacao === 'string' && !obj.idTransacao.includes('LIFETIME')
        ? obj.idTransacao
        : `ASSIN-${Date.now()}`,
    modulosHabilitados: Array.isArray(obj.modulosHabilitados)
      ? obj.modulosHabilitados.map(String)
      : [
          'Auditoria Fiscal Inteligente Explicável',
          'Conciliação ERP em 2 Camadas & Reforma IBS/CBS (LC 214)',
          'Escrituração EFD ICMS/IPI (SPED Fiscal)',
          'Integração TOTVS Protheus (ADVPL/REST)',
          'Manifestação do Destinatário (SEFAZ MD-e)',
          'Certificado Digital A1 no Cofre Backend ICP-Brasil',
          'Gestão Multi-Usuários e Perfis de Acesso',
          'Trilha de Auditoria Imutável'
        ],
    limiteNotasFiscais: 'Ilimitado (Sem restrição de volume)',
    suporteTecnico:
      ciclo === 'bienal'
        ? 'Dedicado + Onboarding'
        : ciclo === 'anual'
        ? 'Prioritário (12h)'
        : ciclo === 'semestral'
        ? 'Prioritário (24h)'
        : 'Padrão (48h úteis)'
  };
}
