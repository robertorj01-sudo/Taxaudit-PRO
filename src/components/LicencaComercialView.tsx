import React, { useEffect, useState } from 'react';
import { type User as FirebaseUser } from 'firebase/auth';
import {
  CicloAssinatura,
  Empresa,
  GatewayPagamento,
  LicencaComercial,
  MetodoPagamento
} from '../types/fiscal';
import {
  COMPARATIVO_RECURSOS_PRO,
  PLANOS_TAXAUDIT_PRO,
  avaliarAcessoAssinatura,
  calcularDataExpiracao,
  formatarNomeCiclo,
  obterPlanoPorCiclo
} from '../services/assinaturaService';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Webhook,
  XCircle
} from 'lucide-react';

interface GatewayConfigResponse {
  gatewayPadrao: GatewayPagamento;
  asaasConfigurado: boolean;
  mercadopagoConfigurado: boolean;
  stripeConfigurado: boolean;
  webhookEndpoint: string;
}

interface CheckoutSessionState {
  checkoutId: string;
  ciclo: CicloAssinatura;
  valorCiclo: number;
  gateway: GatewayPagamento;
  metodoPagamento: MetodoPagamento;
  renovacaoAutomatica: boolean;
  modoSandbox: boolean;
  statusPagamento: 'PENDENTE' | 'APROVADO' | 'CANCELADO' | 'EXPIRADO';
  checkoutUrl?: string | null;
  pixCopiaECola?: string | null;
}

interface LicencaComercialViewProps {
  empresa: Empresa;
  licenca: LicencaComercial;
  setLicenca: React.Dispatch<React.SetStateAction<LicencaComercial>>;
  onSalvar?: (licencaAtualizada: LicencaComercial) => void;
  onNavigate?: (tab: any) => void;
  firebaseUser?: FirebaseUser | null;
  onLoginGoogle?: () => Promise<void>;
  onAtualizarEmpresaAssinatura?: (
    dadosAssinatura: Pick<
      Empresa,
      | 'plano'
      | 'ciclo'
      | 'status'
      | 'dataInicioAssinatura'
      | 'dataExpiracao'
      | 'renovacaoAutomatica'
      | 'gatewayPagamento'
      | 'ultimoPagamentoId'
      | 'valorCiclo'
    >
  ) => Promise<void>;
}

function formatarBRL(valor: number): string {
  return valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

function isSafeHttpsUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export const LicencaComercialView: React.FC<LicencaComercialViewProps> = ({
  empresa,
  licenca,
  setLicenca,
  onSalvar,
  onNavigate,
  firebaseUser,
  onLoginGoogle,
  onAtualizarEmpresaAssinatura
}) => {
  const estado = avaliarAcessoAssinatura(empresa, licenca);
  const [cicloSelecionado, setCicloSelecionado] = useState<CicloAssinatura>(estado.ciclo || 'anual');
  const [gatewaySelecionado, setGatewaySelecionado] = useState<GatewayPagamento>('asaas');
  const [metodoSelecionado, setMetodoSelecionado] = useState<MetodoPagamento>('PIX');
  const [renovacaoAutoCheckout, setRenovacaoAutoCheckout] = useState<boolean>(true);

  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfigResponse | null>(null);
  const [checkoutAtual, setCheckoutAtual] = useState<CheckoutSessionState | null>(null);
  const [carregandoCheckout, setCarregandoCheckout] = useState(false);
  const [verificandoStatus, setVerificandoStatus] = useState(false);
  const [sincronizandoNuvem, setSincronizandoNuvem] = useState(false);
  const [copiadoPix, setCopiadoPix] = useState(false);
  const [feedback, setFeedback] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  useEffect(() => {
    let cancelado = false;
    fetch('/api/assinatura/config')
      .then(res => (res.ok ? res.json() : null))
      .then((data: GatewayConfigResponse | null) => {
        if (!cancelado && data) {
          setGatewayConfig(data);
          if (data.gatewayPadrao && data.gatewayPadrao !== 'sandbox') {
            setGatewaySelecionado(data.gatewayPadrao);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, []);

  // Verifica retorno de checkout externo via query params (?checkout_id=...)
  useEffect(() => {
    if (!firebaseUser) return;
    const params = new URLSearchParams(window.location.search);
    const retornoCheckoutId = params.get('checkout_id');
    if (retornoCheckoutId) {
      verificarPagamentoNoServidor(retornoCheckoutId);
      const urlLimpa = new URL(window.location.href);
      urlLimpa.searchParams.delete('checkout_id');
      urlLimpa.searchParams.delete('checkout_status');
      window.history.replaceState({}, '', urlLimpa.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser?.uid]);

  const mostrarFeedback = (tipo: 'ok' | 'erro', texto: string) => {
    setFeedback({ tipo, texto });
    setTimeout(() => setFeedback(null), 5000);
  };

  const aplicarAssinaturaConfirmada = async (payload: {
    plano: 'TAXAUDIT_PRO';
    ciclo: CicloAssinatura;
    status: 'ativo' | 'vencido' | 'cancelado';
    dataInicioAssinatura: string;
    dataExpiracao: string;
    renovacaoAutomatica: boolean;
    gatewayPagamento: GatewayPagamento;
    ultimoPagamentoId: string;
    valorCiclo: number;
  }) => {
    const planoInfo = obterPlanoPorCiclo(payload.ciclo);
    const novaLicenca: LicencaComercial = {
      ...licenca,
      ativa: payload.status !== 'vencido',
      plano: 'TAXAUDIT_PRO',
      ciclo: payload.ciclo,
      status: payload.status,
      chaveLicenca: `TA-PRO-${payload.ciclo.toUpperCase()}-${payload.ultimoPagamentoId.slice(-6)}`,
      empresaLicenciada: empresa.razaoSocial,
      cnpjLicenciado: empresa.cnpj,
      emailTitular: empresa.emailContato || firebaseUser?.email || licenca.emailTitular,
      dataAtivacao: payload.dataInicioAssinatura,
      dataExpiracao: payload.dataExpiracao,
      validade: `Válida até ${payload.dataExpiracao}`,
      renovacaoAutomatica: payload.renovacaoAutomatica,
      statusPagamento:
        payload.status === 'ativo'
          ? 'ATIVO'
          : payload.status === 'cancelado'
          ? 'CANCELADO'
          : 'VENCIDO',
      valorPago: payload.valorCiclo,
      valorMensalEquivalente: planoInfo.precoMensalEquivalente,
      formaPagamento: payload.renovacaoAutomatica
        ? `Assinatura Recorrente (${payload.gatewayPagamento.toUpperCase()})`
        : `Ciclo Avulso (${payload.gatewayPagamento.toUpperCase()})`,
      gatewayPagamento: payload.gatewayPagamento,
      idTransacao: payload.ultimoPagamentoId,
      suporteTecnico:
        payload.ciclo === 'bienal'
          ? 'Dedicado + Onboarding'
          : payload.ciclo === 'anual'
          ? 'Prioritário (12h)'
          : payload.ciclo === 'semestral'
          ? 'Prioritário (24h)'
          : 'Padrão (48h úteis)'
    };

    setLicenca(novaLicenca);
    if (onSalvar) onSalvar(novaLicenca);

    if (onAtualizarEmpresaAssinatura) {
      setSincronizandoNuvem(true);
      try {
        await onAtualizarEmpresaAssinatura(payload);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao gravar assinatura no Firebase.';
        mostrarFeedback('erro', msg);
      } finally {
        setSincronizandoNuvem(false);
      }
    }
  };

  const iniciarCheckout = async () => {
    if (!firebaseUser) {
      mostrarFeedback('erro', 'Conecte sua conta Google antes de iniciar o checkout da assinatura.');
      return;
    }

    setCarregandoCheckout(true);
    setFeedback(null);
    try {
      const token = await firebaseUser.getIdToken();
      const resp = await fetch('/api/assinatura/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          empresaId: empresa.id,
          cnpj: empresa.cnpj,
          razaoSocial: empresa.razaoSocial,
          email: empresa.emailContato || firebaseUser.email || '',
          ciclo: cicloSelecionado,
          gateway: gatewaySelecionado,
          metodoPagamento: metodoSelecionado,
          renovacaoAutomatica: renovacaoAutoCheckout
        })
      });

      const data = await resp.json();
      if (!resp.ok || !data.sucesso) {
        throw new Error(data.erro || 'Não foi possível criar a sessão de checkout.');
      }

      setCheckoutAtual({
        checkoutId: data.checkoutId,
        ciclo: data.ciclo,
        valorCiclo: data.valorCiclo,
        gateway: data.gateway,
        metodoPagamento: metodoSelecionado,
        renovacaoAutomatica: renovacaoAutoCheckout,
        modoSandbox: Boolean(data.modoSandbox),
        statusPagamento: data.statusPagamento || 'PENDENTE',
        checkoutUrl: data.checkoutUrl || null,
        pixCopiaECola: data.pixCopiaECola || null
      });

      mostrarFeedback(
        'ok',
        data.modoSandbox
          ? 'Checkout em modo Sandbox criado. Confirme o pagamento de teste para liberar o ciclo.'
          : 'Sessão de pagamento gerada no gateway. Conclua o pagamento no link seguro abaixo.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao iniciar checkout.';
      mostrarFeedback('erro', msg);
    } finally {
      setCarregandoCheckout(false);
    }
  };

  const verificarPagamentoNoServidor = async (checkoutIdAlvo?: string) => {
    const id = checkoutIdAlvo || checkoutAtual?.checkoutId;
    if (!id || !firebaseUser) return;
    setVerificandoStatus(true);
    try {
      const token = await firebaseUser.getIdToken();
      const resp = await fetch(`/api/assinatura/status/${encodeURIComponent(id)}`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      const data = await resp.json();
      if (!resp.ok || !data.sucesso) {
        throw new Error(data.erro || 'Não foi possível consultar o status do pagamento.');
      }

      if (data.statusPagamento === 'APROVADO' && data.assinatura) {
        await aplicarAssinaturaConfirmada(data.assinatura);
        setCheckoutAtual(prev => (prev ? { ...prev, statusPagamento: 'APROVADO' } : null));
        mostrarFeedback(
          'ok',
          `Pagamento confirmado! TaxAudit PRO (${formatarNomeCiclo(data.assinatura.ciclo)}) liberado até ${data.assinatura.dataExpiracao}.`
        );
      } else {
        mostrarFeedback('erro', `Status atual no gateway: ${data.statusPagamento}. Conclua o pagamento e verifique novamente.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao consultar gateway.';
      mostrarFeedback('erro', msg);
    } finally {
      setVerificandoStatus(false);
    }
  };

  const confirmarPagamentoSandbox = async () => {
    if (!checkoutAtual || !firebaseUser) return;
    setVerificandoStatus(true);
    try {
      const token = await firebaseUser.getIdToken();
      const resp = await fetch('/api/assinatura/confirmar-sandbox', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ checkoutId: checkoutAtual.checkoutId })
      });
      const data = await resp.json();
      if (!resp.ok || !data.sucesso || !data.assinatura) {
        throw new Error(data.erro || 'Falha ao confirmar pagamento sandbox.');
      }

      await aplicarAssinaturaConfirmada(data.assinatura);
      setCheckoutAtual(prev => (prev ? { ...prev, statusPagamento: 'APROVADO' } : null));
      mostrarFeedback(
        'ok',
        `Assinatura TaxAudit PRO (${formatarNomeCiclo(data.assinatura.ciclo)}) ativada e sincronizada com validade até ${data.assinatura.dataExpiracao}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao confirmar pagamento.';
      mostrarFeedback('erro', msg);
    } finally {
      setVerificandoStatus(false);
    }
  };

  const handleAlternarRenovacao = async () => {
    const novoValor = !estado.renovacaoAutomatica;
    await aplicarAssinaturaConfirmada({
      plano: 'TAXAUDIT_PRO',
      ciclo: estado.ciclo,
      status: estado.statusEfetivo,
      dataInicioAssinatura: estado.dataInicio,
      dataExpiracao: estado.dataExpiracao,
      renovacaoAutomatica: novoValor,
      gatewayPagamento: estado.gatewayPagamento,
      ultimoPagamentoId: empresa.ultimoPagamentoId || licenca.idTransacao || `RENOV-${Date.now()}`,
      valorCiclo: estado.valorCiclo
    });
    mostrarFeedback(
      'ok',
      novoValor
        ? 'Renovação automática ativada para o próximo vencimento.'
        : 'Renovação automática desativada. O plano permanecerá ativo até a data de expiração.'
    );
  };

  const handleCancelarAssinatura = async () => {
    await aplicarAssinaturaConfirmada({
      plano: 'TAXAUDIT_PRO',
      ciclo: estado.ciclo,
      status: 'cancelado',
      dataInicioAssinatura: estado.dataInicio,
      dataExpiracao: estado.dataExpiracao,
      renovacaoAutomatica: false,
      gatewayPagamento: estado.gatewayPagamento,
      ultimoPagamentoId: empresa.ultimoPagamentoId || licenca.idTransacao || `CANC-${Date.now()}`,
      valorCiclo: estado.valorCiclo
    });
    mostrarFeedback(
      'ok',
      `Assinatura cancelada sem multa. O acesso PRO segue liberado até ${estado.dataExpiracao}.`
    );
  };

  const handleSimularExpiracao = async () => {
    const ontem = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await aplicarAssinaturaConfirmada({
      plano: 'TAXAUDIT_PRO',
      ciclo: estado.ciclo,
      status: 'vencido',
      dataInicioAssinatura: estado.dataInicio,
      dataExpiracao: ontem,
      renovacaoAutomatica: false,
      gatewayPagamento: estado.gatewayPagamento,
      ultimoPagamentoId: empresa.ultimoPagamentoId || licenca.idTransacao || `EXP-${Date.now()}`,
      valorCiclo: estado.valorCiclo
    });
    mostrarFeedback(
      'erro',
      `Simulação aplicada: assinatura vencida em ${ontem}. Os módulos avançados foram bloqueados até a renovação.`
    );
  };

  const handleReativarCicloAtual = async () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const novaExp = calcularDataExpiracao(hoje, estado.ciclo);
    const planoInfo = obterPlanoPorCiclo(estado.ciclo);
    await aplicarAssinaturaConfirmada({
      plano: 'TAXAUDIT_PRO',
      ciclo: estado.ciclo,
      status: 'ativo',
      dataInicioAssinatura: hoje,
      dataExpiracao: novaExp,
      renovacaoAutomatica: true,
      gatewayPagamento: 'sandbox',
      ultimoPagamentoId: `REAT-${Date.now()}`,
      valorCiclo: planoInfo.valorCiclo
    });
    mostrarFeedback('ok', `Assinatura reativada no ciclo ${formatarNomeCiclo(estado.ciclo)} até ${novaExp}.`);
  };

  const planoCheckoutInfo = obterPlanoPorCiclo(cicloSelecionado);
  const safeCheckoutUrl = isSafeHttpsUrl(checkoutAtual?.checkoutUrl);
  const qualquerGatewayRealConfigurado = Boolean(
    gatewayConfig?.asaasConfigurado ||
      gatewayConfig?.mercadopagoConfigurado ||
      gatewayConfig?.stripeConfigurado
  );

  return (
    <div className="space-y-8 pb-8">
      {/* Cabeçalho Comercial & Status da Assinatura Atual */}
      <section className="bg-slate-950 text-white rounded-2xl border border-slate-800 shadow-lg p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
              <Sparkles className="w-4 h-4" />
              <span>TaxAudit PRO &middot; Assinatura Corporativa</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Planos por Ciclo com Economia Progressiva
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Auditoria de NF-e/CT-e/NFS-e, conciliação ERP em 2 camadas, simulador da Reforma Tributária (IBS/CBS LC 214) e cofre backend ICP-Brasil em uma assinatura transparente, sem taxa de adesão.
            </p>
          </div>

          {/* Card de Status Atual da Empresa */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 min-w-[300px] space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Status da Assinatura
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-md text-[11px] font-extrabold uppercase ${
                  estado.statusEfetivo === 'ativo'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : estado.statusEfetivo === 'cancelado'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                }`}
              >
                {estado.statusEfetivo === 'ativo'
                  ? 'ATIVO'
                  : estado.statusEfetivo === 'cancelado'
                  ? 'CANCELADO (ACESSO ATÉ VENC.)'
                  : 'VENCIDO'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs pt-1 border-t border-slate-800">
              <div>
                <p className="text-slate-400 text-[11px]">Ciclo contratado</p>
                <p className="font-bold text-white">{formatarNomeCiclo(estado.ciclo)}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Expira em</p>
                <p className="font-mono tabular-nums font-bold text-white">{estado.dataExpiracao}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Saldo do ciclo</p>
                <p
                  className={`font-mono tabular-nums font-bold ${
                    estado.diasRestantes < 0
                      ? 'text-rose-400'
                      : estado.expiraEmBreve
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {estado.diasRestantes >= 0 ? `${estado.diasRestantes} dias` : 'Expirado'}
                </p>
              </div>
              <div>
                <p className="text-slate-400 text-[11px]">Renovação</p>
                <button
                  type="button"
                  onClick={handleAlternarRenovacao}
                  className="font-bold text-emerald-400 hover:text-emerald-300 underline underline-offset-2 text-left"
                >
                  {estado.renovacaoAutomatica ? 'Automática' : 'Avulsa (Manual)'}
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400 truncate max-w-[180px]" title={empresa.razaoSocial}>
                CNPJ: <strong className="font-mono text-slate-200">{empresa.cnpj}</strong>
              </span>
              <div className="flex items-center gap-2">
                {estado.statusEfetivo === 'ativo' && (
                  <button
                    type="button"
                    onClick={handleCancelarAssinatura}
                    className="text-slate-400 hover:text-amber-300 font-semibold transition"
                  >
                    Cancelar ciclo
                  </button>
                )}
                {estado.statusEfetivo !== 'vencido' ? (
                  <button
                    type="button"
                    onClick={handleSimularExpiracao}
                    className="text-slate-500 hover:text-rose-300 font-semibold transition"
                    title="Testar bloqueio automático de módulos PRO ao vencer"
                  >
                    Testar vencimento
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleReativarCicloAtual}
                    className="text-emerald-400 hover:text-emerald-300 font-bold transition"
                  >
                    Reativar ciclo teste
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            feedback.tipo === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.tipo === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{feedback.texto}</span>
          </div>
          {sincronizandoNuvem && <span className="text-[11px] font-mono">Sincronizando Firebase...</span>}
        </div>
      )}

      {/* Alerta se a assinatura estiver vencida */}
      {!estado.acessoProLiberado && (
        <div className="bg-rose-50 border border-rose-300 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-rose-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-extrabold text-rose-950">
                Assinatura vencida em {estado.dataExpiracao} — Acesso PRO suspenso
              </h2>
              <p className="text-xs text-rose-800 mt-1">
                Seus dados e cadastros permanecem preservados no Firebase e no Banco Interno. Escolha um dos 4 ciclos abaixo para liberar imediatamente auditoria, conciliação e SPED.
              </p>
            </div>
          </div>
          <a
            href="#checkout-taxaudit"
            className="px-4 py-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shrink-0 text-center transition"
          >
            Renovar TaxAudit PRO
          </a>
        </div>
      )}

      {/* Escada de Planos nos 4 Ciclos */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Escolha o ciclo de assinatura do TaxAudit PRO
            </h2>
            <p className="text-xs text-slate-600">
              Mesmo conjunto completo de recursos fiscais em todos os ciclos — você escolhe o horizonte e o desconto.
            </p>
          </div>
          <span className="text-xs font-semibold text-emerald-700">
            Garantia de reembolso integral em até 7 dias
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
          {PLANOS_TAXAUDIT_PRO.map(plano => {
            const selecionado = cicloSelecionado === plano.ciclo;
            const eCicloAtivo = estado.acessoProLiberado && estado.ciclo === plano.ciclo;
            const destaque = Boolean(plano.destaque);

            return (
              <div
                key={plano.ciclo}
                className={`rounded-2xl p-6 flex flex-col justify-between transition border ${
                  destaque
                    ? 'bg-slate-900 text-white border-emerald-500 shadow-lg ring-1 ring-emerald-500/40'
                    : selecionado
                    ? 'bg-white text-slate-900 border-emerald-600 shadow-md'
                    : 'bg-white text-slate-900 border-slate-200 hover:border-slate-300 shadow-2xs'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 min-h-[24px]">
                    <h3 className={`text-base font-extrabold ${destaque ? 'text-white' : 'text-slate-900'}`}>
                      {plano.titulo}
                    </h3>
                    {plano.badge && (
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wide ${
                          destaque
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        }`}
                      >
                        {plano.badge}
                      </span>
                    )}
                  </div>

                  <p className={`text-xs leading-relaxed ${destaque ? 'text-slate-300' : 'text-slate-500'}`}>
                    {plano.subtitulo}
                  </p>

                  {/* Preço Equivalente Mensal + Total do Ciclo */}
                  <div className="pt-2 border-t border-slate-200/20">
                    <div className="flex items-baseline gap-1">
                      <span
                        className={`text-3xl font-black font-mono tabular-nums tracking-tight ${
                          destaque ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {formatarBRL(plano.precoMensalEquivalente)}
                      </span>
                      <span className={`text-xs font-semibold ${destaque ? 'text-slate-300' : 'text-slate-500'}`}>
                        /mês
                      </span>
                    </div>

                    <p
                      className={`text-xs font-mono tabular-nums mt-1.5 font-semibold ${
                        destaque ? 'text-emerald-300' : 'text-slate-700'
                      }`}
                    >
                      {plano.cobrancaDescricao}
                    </p>

                    <div className="min-h-[20px] mt-1">
                      {plano.economiaReais > 0 ? (
                        <p
                          className={`text-[11px] font-bold font-mono tabular-nums ${
                            destaque ? 'text-emerald-400' : 'text-emerald-700'
                          }`}
                        >
                          Economize {formatarBRL(plano.economiaReais)} no ciclo
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400">Preço base sem fidelidade</p>
                      )}
                    </div>
                  </div>

                  <div
                    className={`text-[11px] p-3 rounded-lg border ${
                      destaque
                        ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <strong className={destaque ? 'text-white' : 'text-slate-800'}>Indicado para:</strong>{' '}
                    {plano.idealPara}
                  </div>
                </div>

                <div className="pt-6 space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCicloSelecionado(plano.ciclo);
                      const el = document.getElementById('checkout-taxaudit');
                      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition ${
                      destaque
                        ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                        : selecionado
                        ? 'bg-slate-900 hover:bg-slate-800 text-white'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-900'
                    }`}
                  >
                    <span>{selecionado ? `Selecionado: ${plano.titulo}` : plano.cta}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  {eCicloAtivo && (
                    <p className="text-[10px] text-center font-bold text-emerald-500 uppercase tracking-wider">
                      Ciclo atual da empresa
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Tabela Comparativa de Recursos por Ciclo */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">
              Tabela Comparativa de Recursos & Capacidades
            </h2>
            <p className="text-xs text-slate-500">
              Comparação transparente de escopo fiscal, CNPJs gerenciados no Firebase e SLA de atendimento.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">TaxAudit PRO · Todos os ciclos</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-extrabold border-b border-slate-200">
              <tr>
                <th className="py-3 px-6">Recurso / Capacidade</th>
                <th className="py-3 px-4 text-center">Mensal</th>
                <th className="py-3 px-4 text-center">Semestral</th>
                <th className="py-3 px-4 text-center bg-emerald-50/70 text-emerald-900">
                  Anual (Mais vantajoso)
                </th>
                <th className="py-3 px-4 text-center">Bienal (24m)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {COMPARATIVO_RECURSOS_PRO.map((linha, idx) => (
                <tr key={idx} className="hover:bg-slate-50/60">
                  <td className="py-3 px-6 font-semibold text-slate-800">{linha.recurso}</td>
                  <td className="py-3 px-4 text-center text-slate-600 font-medium">{linha.mensal}</td>
                  <td className="py-3 px-4 text-center text-slate-600 font-medium">{linha.semestral}</td>
                  <td className="py-3 px-4 text-center font-bold text-emerald-800 bg-emerald-50/40">
                    {linha.anual}
                  </td>
                  <td className="py-3 px-4 text-center font-bold text-slate-900">{linha.bienal}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Checkout & Ativação Automática via Gateway */}
      <section
        id="checkout-taxaudit"
        className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-6 sm:p-8 space-y-6"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-emerald-600" />
              <span>Checkout & Ativação Automática no Firebase</span>
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Ao confirmar o pagamento no gateway, gravamos automaticamente <code className="font-mono text-slate-800">plano</code>, <code className="font-mono text-slate-800">ciclo</code>, <code className="font-mono text-slate-800">status: ativo</code> e <code className="font-mono text-slate-800">dataExpiracao</code> no documento da empresa.
            </p>
          </div>
          {!firebaseUser && onLoginGoogle && (
            <button
              type="button"
              onClick={onLoginGoogle}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-2 shrink-0"
            >
              <Cloud className="w-4 h-4 text-emerald-400" />
              <span>Conectar Google para Salvar no Firebase</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Configuração do Checkout */}
          <div className="lg:col-span-2 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1.5">
                  1. Ciclo Selecionado
                </label>
                <select
                  value={cicloSelecionado}
                  onChange={e => {
                    setCicloSelecionado(e.target.value as CicloAssinatura);
                    setCheckoutAtual(null);
                  }}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900"
                >
                  {PLANOS_TAXAUDIT_PRO.map(p => (
                    <option key={p.ciclo} value={p.ciclo}>
                      {p.titulo} — {formatarBRL(p.valorCiclo)} ({formatarBRL(p.precoMensalEquivalente)}/mês)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1.5">
                  2. Gateway de Pagamento
                </label>
                <select
                  value={gatewaySelecionado}
                  onChange={e => {
                    setGatewaySelecionado(e.target.value as GatewayPagamento);
                    setCheckoutAtual(null);
                  }}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900"
                >
                  <option value="asaas">
                    Asaas {gatewayConfig?.asaasConfigurado ? '(Live Conectado)' : '(Modo Sandbox)'}
                  </option>
                  <option value="mercadopago">
                    Mercado Pago {gatewayConfig?.mercadopagoConfigurado ? '(Live Conectado)' : '(Modo Sandbox)'}
                  </option>
                  <option value="stripe">
                    Stripe {gatewayConfig?.stripeConfigurado ? '(Live Conectado)' : '(Modo Sandbox)'}
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1.5">
                  3. Forma de Pagamento
                </label>
                <select
                  value={metodoSelecionado}
                  onChange={e => {
                    const metodo = e.target.value as MetodoPagamento;
                    setMetodoSelecionado(metodo);
                    if (metodo === 'CARTAO') setRenovacaoAutoCheckout(true);
                    setCheckoutAtual(null);
                  }}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900"
                >
                  <option value="PIX">PIX Instantâneo</option>
                  <option value="CARTAO">Cartão de Crédito</option>
                  <option value="BOLETO">Boleto Bancário</option>
                </select>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={renovacaoAutoCheckout}
                onChange={e => setRenovacaoAutoCheckout(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-600"
              />
              <div className="text-xs">
                <span className="font-bold text-slate-900">
                  Ativar renovação automática ao fim do ciclo ({planoCheckoutInfo.titulo})
                </span>
                <p className="text-slate-500 mt-0.5">
                  Se desmarcado, o ciclo será avulso (sem cobrança automática no vencimento) e você receberá aviso para renovar antes de {calcularDataExpiracao(new Date().toISOString().slice(0, 10), cicloSelecionado)}.
                </p>
              </div>
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={iniciarCheckout}
                disabled={carregandoCheckout}
                className="px-5 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-2 transition"
              >
                {carregandoCheckout ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4" />
                )}
                <span>
                  Gerar Cobrança ({planoCheckoutInfo.titulo} &middot; {formatarBRL(planoCheckoutInfo.valorCiclo)})
                </span>
              </button>

              {!qualquerGatewayRealConfigurado && (
                <span className="text-[11px] text-slate-500">
                  Nenhuma chave de gateway no <code className="font-mono">.env</code>: checkout opera em Sandbox seguro para testes.
                </span>
              )}
            </div>

            {/* Sessão de Checkout Gerada */}
            {checkoutAtual && (
              <div className="p-5 rounded-xl bg-slate-50 border border-slate-300 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      Sessão {checkoutAtual.modoSandbox ? 'Sandbox' : checkoutAtual.gateway.toUpperCase()}
                    </p>
                    <p className="text-xs font-mono font-bold text-slate-900">
                      ID: {checkoutAtual.checkoutId}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded text-[11px] font-extrabold ${
                      checkoutAtual.statusPagamento === 'APROVADO'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {checkoutAtual.statusPagamento}
                  </span>
                </div>

                {checkoutAtual.pixCopiaECola && checkoutAtual.statusPagamento !== 'APROVADO' && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold text-slate-700">PIX Copia e Cola (Prévia de Teste)</p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={checkoutAtual.pixCopiaECola}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-[11px] text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(checkoutAtual.pixCopiaECola || '');
                          setCopiadoPix(true);
                          setTimeout(() => setCopiadoPix(false), 2000);
                        }}
                        className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        {copiadoPix ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiadoPix ? 'Copiado' : 'Copiar'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  {safeCheckoutUrl && checkoutAtual.statusPagamento !== 'APROVADO' && (
                    <a
                      href={safeCheckoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-2"
                    >
                      <span>Abrir Pagamento no Gateway</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}

                  {checkoutAtual.modoSandbox && checkoutAtual.statusPagamento !== 'APROVADO' && (
                    <button
                      type="button"
                      onClick={confirmarPagamentoSandbox}
                      disabled={verificandoStatus}
                      className="px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Confirmar Pagamento (Sandbox) & Ativar PRO</span>
                    </button>
                  )}

                  {!checkoutAtual.modoSandbox && checkoutAtual.statusPagamento !== 'APROVADO' && (
                    <button
                      type="button"
                      onClick={() => verificarPagamentoNoServidor()}
                      disabled={verificandoStatus}
                      className="px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-2"
                    >
                      <RefreshCw className={`w-4 h-4 ${verificandoStatus ? 'animate-spin' : ''}`} />
                      <span>Verificar Pagamento no Gateway</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Resumo Financeiro do Pedido */}
          <div className="bg-slate-50 rounded-xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              Resumo do Ciclo Selecionado
            </h3>
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Empresa:</span>
                <span className="font-bold text-slate-900 text-right truncate max-w-[160px]">{empresa.nomeFantasia || empresa.razaoSocial}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">CNPJ:</span>
                <span className="font-mono text-slate-800">{empresa.cnpj}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Ciclo:</span>
                <span className="font-bold text-slate-900">{planoCheckoutInfo.titulo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Equivalente mensal:</span>
                <span className="font-mono tabular-nums font-bold text-slate-900">
                  {formatarBRL(planoCheckoutInfo.precoMensalEquivalente)}/mês
                </span>
              </div>
              {planoCheckoutInfo.economiaReais > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Economia total:</span>
                  <span className="font-mono tabular-nums font-bold">
                    -{formatarBRL(planoCheckoutInfo.economiaReais)}
                  </span>
                </div>
              )}
              <div className="pt-3 border-t border-slate-200 flex justify-between items-baseline">
                <span className="font-extrabold text-slate-900">Total do ciclo:</span>
                <span className="text-lg font-black font-mono tabular-nums text-slate-900">
                  {formatarBRL(planoCheckoutInfo.valorCiclo)}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Nova validade prevista até{' '}
                <strong className="font-mono text-slate-800">
                  {calcularDataExpiracao(new Date().toISOString().slice(0, 10), cicloSelecionado)}
                </strong>
                .
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Regras Claras de Renovação, Cancelamento e Reembolso */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2">
          <div className="flex items-center gap-2 text-slate-900 font-extrabold text-xs">
            <Calendar className="w-4 h-4 text-emerald-600" />
            <span>Renovação Recorrente ou Avulsa</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            No cartão ou assinatura recorrente, a renovação ocorre ao fim do ciclo pelo valor vigente. Em pagamentos avulsos (PIX ou Boleto), você decide manualmente antes da <code className="font-mono">dataExpiracao</code>, sem surpresas na fatura.
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2">
          <div className="flex items-center gap-2 text-slate-900 font-extrabold text-xs">
            <XCircle className="w-4 h-4 text-amber-600" />
            <span>Cancelamento Sem Multas</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Você pode cancelar a qualquer momento antes da próxima renovação. O status passa para <code className="font-mono">cancelado</code>, a cobrança futura é interrompida e o acesso PRO continua liberado até o último dia já pago.
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2">
          <div className="flex items-center gap-2 text-slate-900 font-extrabold text-xs">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Reembolso Integral em 7 Dias</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Primeira contratação ou mudança de ciclo conta com garantia incondicional de 7 dias corridos (CDC Art. 49). Caso não atenda à sua operação fiscal, devolvemos 100% do valor pago pelo mesmo meio de pagamento.
          </p>
        </div>
      </section>

      {/* Guia Técnico de Webhook & Estrutura Firestore */}
      <section className="bg-slate-900 text-slate-200 rounded-2xl border border-slate-800 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-extrabold text-white">
              Arquitetura de Webhook & Schema no Firestore (<code className="font-mono text-emerald-300">/empresas/&#123;empresaId&#125;</code>)
            </h3>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('empresa')}
              className="text-xs text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1"
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Ver Cadastro da Empresa</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
            <p className="font-bold text-slate-100 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
              <span>Endpoint Webhook Seguro & Variáveis (.env)</span>
            </p>
            <p className="text-slate-400">
              Endpoint POST com verificação criptográfica de assinatura (HMAC / Token):{' '}
              <code className="font-mono text-emerald-300">{gatewayConfig?.webhookEndpoint || '/api/webhooks/pagamento'}</code>
            </p>
            <p className="text-slate-400 font-mono text-[11px] leading-relaxed">
              ASAAS_API_KEY · ASAAS_WEBHOOK_TOKEN · MERCADOPAGO_ACCESS_TOKEN · MERCADOPAGO_WEBHOOK_SECRET · STRIPE_SECRET_KEY · STRIPE_WEBHOOK_SECRET
            </p>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
            <p className="font-bold text-slate-100">Campos gravados no documento da empresa (Firestore)</p>
            <pre className="font-mono text-[11px] text-emerald-300 overflow-x-auto leading-relaxed">
{`plano: "TAXAUDIT_PRO"
ciclo: "${estado.ciclo}" // mensal | semestral | anual | bienal
status: "${estado.statusEfetivo}" // ativo | vencido | cancelado
dataExpiracao: "${estado.dataExpiracao}"
renovacaoAutomatica: ${estado.renovacaoAutomatica}
gatewayPagamento: "${estado.gatewayPagamento}"`}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
};
