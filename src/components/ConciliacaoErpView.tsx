import React, { useEffect, useMemo, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  DocumentoFiscal,
  DocumentoFiscalNormalizado,
  Empresa,
  ItemConciliacaoFiscal,
  LoteConciliacaoFiscal,
  RegimeTributario,
  StatusConciliacaoFiscal
} from '../types/fiscal';
import { EmpresaFirestoreRecord } from '../services/empresaFirebaseService';
import {
  executarConciliacaoFiscal,
  exportarConciliacaoCsv,
  importarArquivosBaseOficial,
  normalizarDocumentoParaConciliacao,
  obterAliquotasReformaPorAno
} from '../services/conciliacaoFiscalService';
import {
  carregarItensLoteFirestore,
  excluirLoteConciliacaoFirestore,
  listarLotesConciliacaoFirestore,
  salvarLoteConciliacaoFirestore
} from '../services/conciliacaoFirebaseService';
import { XmlFiscalParser } from '../services/xmlParser';
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  CloudUpload,
  Download,
  FileSpreadsheet,
  History,
  KeyRound,
  LogIn,
  Printer,
  Radio,
  Search,
  Trash2,
  Upload,
  X
} from 'lucide-react';

interface ConciliacaoErpViewProps {
  empresa: Empresa;
  empresasNuvem?: EmpresaFirestoreRecord[];
  documentos: DocumentoFiscal[];
  firebaseUser?: FirebaseUser | null;
  onLoginGoogle?: () => Promise<void>;
  onNavigate?: (tab: any) => void;
  onAddAuditLog?: (operacao: any, docId: string, chave: string, justificativa: string) => void;
}

const formatBRL = (valor: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valor || 0);

const STATUS_META: Record<
  StatusConciliacaoFiscal,
  { label: string; badgeClass: string; shortLabel: string }
> = {
  CONCILIADO: {
    label: 'Conciliado',
    shortLabel: 'Conciliado',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  },
  DIVERGENCIA_VALOR_ALIQUOTA: {
    label: 'Divergência de Valor / Alíquota',
    shortLabel: 'Divergência',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  },
  SO_BASE_INTERNA: {
    label: 'Só na Base Interna',
    shortLabel: 'Só Interna',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200'
  },
  SO_BASE_OFICIAL: {
    label: 'Só na Base Oficial',
    shortLabel: 'Só Oficial',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200'
  }
};

export const ConciliacaoErpView: React.FC<ConciliacaoErpViewProps> = ({
  empresa,
  empresasNuvem = [],
  documentos,
  firebaseUser = null,
  onLoginGoogle,
  onNavigate,
  onAddAuditLog
}) => {
  // Empresas disponíveis no seletor (ativa + salvas na nuvem)
  const empresasDisponiveis = useMemo(() => {
    const mapa = new Map<string, Empresa>();
    mapa.set(empresa.id, empresa);
    for (const emp of empresasNuvem) {
      if (!mapa.has(emp.id)) mapa.set(emp.id, emp);
    }
    return Array.from(mapa.values());
  }, [empresa, empresasNuvem]);

  const competenciaInicial = useMemo(() => {
    const primeiraData = documentos.find(d => d.dataEmissao && d.dataEmissao.length >= 7)?.dataEmissao;
    return primeiraData ? primeiraData.slice(0, 7) : new Date().toISOString().slice(0, 7);
  }, [documentos]);

  const [empresaSelecionadaId, setEmpresaSelecionadaId] = useState<string>(empresa.id);
  const [competencia, setCompetencia] = useState<string>(competenciaInicial);
  const [considerarTodosPeriodos, setConsiderarTodosPeriodos] = useState<boolean>(true);
  const [regimeFiltro, setRegimeFiltro] = useState<RegimeTributario>(empresa.regimeTributario);
  const [anoReforma, setAnoReforma] = useState<number>(empresa.anoTransicaoReforma || 2026);

  const empresaFiltro = useMemo(
    () => empresasDisponiveis.find(e => e.id === empresaSelecionadaId) || empresa,
    [empresasDisponiveis, empresaSelecionadaId, empresa]
  );

  useEffect(() => {
    setEmpresaSelecionadaId(empresa.id);
    setRegimeFiltro(empresa.regimeTributario);
    if (empresa.anoTransicaoReforma) {
      setAnoReforma(empresa.anoTransicaoReforma);
    }
  }, [empresa]);

  // Camada 1: Base Oficial Importada / Sincronizada
  const [docsOficiais, setDocsOficiais] = useState<DocumentoFiscalNormalizado[]>([]);
  const [fontesOficiais, setFontesOficiais] = useState<string[]>([]);
  const [importandoOficial, setImportandoOficial] = useState(false);

  // Status A1 no servidor
  const [a1AtivoServidor, setA1AtivoServidor] = useState(false);
  const [sincronizandoDfe, setSincronizandoDfe] = useState(false);
  const [ambienteDfe, setAmbienteDfe] = useState<'1' | '2'>('2');

  // Filtros da Grade de Conciliação
  const [statusFiltro, setStatusFiltro] = useState<'TODOS' | StatusConciliacaoFiscal>('TODOS');
  const [buscaTexto, setBuscaTexto] = useState('');
  const [itemSelecionado, setItemSelecionado] = useState<ItemConciliacaoFiscal | null>(null);

  // Histórico e visualização de lote salvo do Firestore
  const [lotesSalvos, setLotesSalvos] = useState<LoteConciliacaoFiscal[]>([]);
  const [carregandoHistorico, setCarregandoHistorico] = useState(false);
  const [salvandoLote, setSalvandoLote] = useState(false);
  const [loteHistoricoAtivo, setLoteHistoricoAtivo] = useState<{
    lote: LoteConciliacaoFiscal;
    itens: ItemConciliacaoFiscal[];
  } | null>(null);

  const [erroOperacao, setErroOperacao] = useState<string | null>(null);
  const [mensagemSucesso, setMensagemSucesso] = useState<string | null>(null);

  const aliquotasReforma = useMemo(
    () =>
      obterAliquotasReformaPorAno(
        anoReforma,
        empresaFiltro.aliquotaIbsPadrao,
        empresaFiltro.aliquotaCbsPadrao
      ),
    [anoReforma, empresaFiltro.aliquotaIbsPadrao, empresaFiltro.aliquotaCbsPadrao]
  );

  const verificarVaultECarregarHistorico = async () => {
    if (!firebaseUser) {
      setA1AtivoServidor(false);
      setLotesSalvos([]);
      return;
    }

    setCarregandoHistorico(true);
    try {
      const token = await firebaseUser.getIdToken();
      const [statusResp, lotes] = await Promise.all([
        fetch('/api/certificado/a1/status', {
          headers: { Authorization: `Bearer ${token}` }
        }),
        listarLotesConciliacaoFirestore(firebaseUser.uid)
      ]);

      if (statusResp.ok) {
        const statusJson = await statusResp.json();
        setA1AtivoServidor(Boolean(statusJson.configurado));
      } else {
        setA1AtivoServidor(false);
      }
      setLotesSalvos(lotes);
    } catch {
      setA1AtivoServidor(false);
    } finally {
      setCarregandoHistorico(false);
    }
  };

  useEffect(() => {
    void verificarVaultECarregarHistorico();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser?.uid]);

  // Camada 2: Motor de Conciliação em tempo real
  const resultadoConciliacao = useMemo(() => {
    if (loteHistoricoAtivo) {
      return loteHistoricoAtivo;
    }
    const competenciaValida = /^\d{4}-\d{2}$/.test(competencia)
      ? competencia
      : new Date().toISOString().slice(0, 7);

    return executarConciliacaoFiscal({
      empresa: empresaFiltro,
      competencia: competenciaValida,
      competenciaFiltro: considerarTodosPeriodos ? '' : competenciaValida,
      regimeTributario: regimeFiltro,
      anoReforma,
      fonteOficial: fontesOficiais.length > 0 ? fontesOficiais.join(', ') : 'Aguardando importação oficial',
      documentosInternos: documentos,
      documentosOficiais: docsOficiais
    });
  }, [
    loteHistoricoAtivo,
    empresaFiltro,
    competencia,
    considerarTodosPeriodos,
    regimeFiltro,
    anoReforma,
    fontesOficiais,
    documentos,
    docsOficiais
  ]);

  const { lote, itens } = resultadoConciliacao;

  const itensFiltrados = useMemo(() => {
    const q = buscaTexto.trim().toLowerCase();
    return itens.filter(item => {
      if (statusFiltro !== 'TODOS' && item.statusConciliacao !== statusFiltro) {
        return false;
      }
      if (!q) return true;
      return (
        item.numero.toLowerCase().includes(q) ||
        item.chaveAcesso.toLowerCase().includes(q) ||
        item.emitenteRazao.toLowerCase().includes(q) ||
        item.emitenteCnpj.toLowerCase().includes(q) ||
        item.cfopInterno.toLowerCase().includes(q) ||
        item.cfopOficial.toLowerCase().includes(q)
      );
    });
  }, [itens, statusFiltro, buscaTexto]);

  const handleImportarArquivosOficiais = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setErroOperacao(null);
    setMensagemSucesso(null);
    setLoteHistoricoAtivo(null);
    setImportandoOficial(true);

    try {
      const { registros, fontes } = await importarArquivosBaseOficial(
        files,
        empresaFiltro,
        anoReforma
      );
      if (registros.length === 0) {
        setErroOperacao(
          'Nenhum documento fiscal reconhecido nos arquivos enviados. Verifique se o layout é XML (NF-e/CT-e/NFS-e), SPED EFD (.txt), CSV ou JSON.'
        );
        return;
      }

      setDocsOficiais(prev => [...prev, ...registros]);
      setFontesOficiais(prev => Array.from(new Set([...prev, ...fontes])));
      setMensagemSucesso(
        `${registros.length} registro(s) oficial(is) carregado(s) para cruzamento com o ERP.`
      );
      if (onAddAuditLog) {
        onAddAuditLog(
          'IMPORTACAO',
          'BASE_OFICIAL',
          empresaFiltro.cnpj,
          `Importação assistida na Camada 1 (${fontes.join(', ')}): ${registros.length} documento(s).`
        );
      }
    } catch (err) {
      setErroOperacao(
        err instanceof Error ? err.message : 'Falha ao importar arquivos da base oficial.'
      );
    } finally {
      setImportandoOficial(false);
      e.target.value = '';
    }
  };

  const handleSincronizarDfeBackend = async () => {
    setErroOperacao(null);
    setMensagemSucesso(null);
    setLoteHistoricoAtivo(null);

    if (!firebaseUser) {
      setErroOperacao('Faça login com sua conta Google para consultar a SEFAZ via backend seguro.');
      return;
    }

    if (!a1AtivoServidor) {
      setErroOperacao(
        'Nenhum Certificado Digital A1 está carregado na memória do backend. Carregue o arquivo .pfx na aba Certificado Digital primeiro.'
      );
      return;
    }

    setSincronizandoDfe(true);
    try {
      const token = await firebaseUser.getIdToken();
      const resp = await fetch('/api/dfe/consultar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          cnpj: empresaFiltro.cnpj,
          uf: empresaFiltro.uf,
          ambiente: ambienteDfe,
          ultimoNsu: '000000000000000'
        })
      });

      const data = await resp.json();
      if (!resp.ok || !data.sucesso) {
        setErroOperacao(data.erro || 'Falha ao consultar Distribuição DF-e na SEFAZ.');
        return;
      }

      const xmls: string[] = Array.isArray(data.documentosXml) ? data.documentosXml : [];
      if (xmls.length > 0) {
        const normalizados = xmls.map(xml => {
          const parsed = XmlFiscalParser.parseNFeXml(xml);
          return normalizarDocumentoParaConciliacao(
            parsed,
            'BASE_OFICIAL',
            anoReforma,
            empresaFiltro.aliquotaIbsPadrao,
            empresaFiltro.aliquotaCbsPadrao
          );
        });
        setDocsOficiais(prev => [...prev, ...normalizados]);
        setFontesOficiais(prev => Array.from(new Set([...prev, 'SEFAZ DF-e (A1 mTLS)'])));
        setMensagemSucesso(
          `SEFAZ DF-e (${data.cStat}): ${normalizados.length} XML(s) sincronizado(s) para conciliação.`
        );
      } else {
        setMensagemSucesso(
          `SEFAZ DF-e retornou código ${data.cStat} — ${data.xMotivo} (0 novos documentos no NSU atual).`
        );
      }
    } catch (err) {
      setErroOperacao(
        err instanceof Error ? err.message : 'Erro ao sincronizar documentos DF-e no backend.'
      );
    } finally {
      setSincronizandoDfe(false);
    }
  };

  const handleSalvarLoteFirestore = async () => {
    setErroOperacao(null);
    setMensagemSucesso(null);

    if (!firebaseUser) {
      setErroOperacao('Entre com sua conta Google para salvar o lote de conciliação no Firebase.');
      return;
    }

    if (itens.length === 0) {
      setErroOperacao('Não há documentos na grade atual para gravar um lote de conciliação.');
      return;
    }

    setSalvandoLote(true);
    try {
      const salvo = await salvarLoteConciliacaoFirestore(empresaFiltro, lote, itens);
      setLotesSalvos(prev => [salvo, ...prev.filter(x => x.id !== salvo.id)]);
      setMensagemSucesso(
        `Apuração ${salvo.competencia} salva no Firebase (${itens.length} item(ns) auditado(s)).`
      );
      if (onAddAuditLog) {
        onAddAuditLog(
          'ANALISE_MOTOR',
          salvo.id,
          salvo.cnpj,
          `Conciliação ERP x Base Oficial salva no Firestore (${salvo.qtdDivergentes + salvo.qtdSoInterna + salvo.qtdSoOficial} divergências).`
        );
      }
    } catch (err) {
      setErroOperacao(
        err instanceof Error ? err.message : 'Não foi possível salvar a conciliação no Firebase.'
      );
    } finally {
      setSalvandoLote(false);
    }
  };

  const handleAbrirLoteHistorico = async (loteHist: LoteConciliacaoFiscal) => {
    setErroOperacao(null);
    setMensagemSucesso(null);
    try {
      const itensLote = await carregarItensLoteFirestore(loteHist.id);
      setLoteHistoricoAtivo({ lote: loteHist, itens: itensLote });
      setStatusFiltro('TODOS');
      setMensagemSucesso(`Visualizando histórico salvo da competência ${loteHist.competencia}.`);
    } catch (err) {
      setErroOperacao(
        err instanceof Error ? err.message : 'Falha ao carregar os itens do lote salvo.'
      );
    }
  };

  const handleExcluirLoteHistorico = async (loteId: string) => {
    setErroOperacao(null);
    try {
      await excluirLoteConciliacaoFirestore(loteId);
      setLotesSalvos(prev => prev.filter(x => x.id !== loteId));
      if (loteHistoricoAtivo?.lote.id === loteId) {
        setLoteHistoricoAtivo(null);
      }
    } catch (err) {
      setErroOperacao(err instanceof Error ? err.message : 'Falha ao excluir lote do Firebase.');
    }
  };

  const totalDivergencias = lote.qtdDivergentes + lote.qtdSoInterna + lote.qtdSoOficial;

  return (
    <div className="space-y-6">
      {/* Cabeçalho Operacional */}
      <div className="bg-slate-900 p-6 rounded-xl text-white border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
            <ArrowLeftRight className="w-4 h-4" />
            <span>ERP Fiscal em 2 Camadas · Apuração Assistida &amp; Reforma Tributária</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Conciliação Fiscal &amp; Conferência IBS / CBS
          </h1>
          <p className="text-slate-300 text-xs sm:text-sm max-w-3xl">
            Cruze os lançamentos internos do ERP contra XMLs, arquivos SPED EFD, relatórios da Receita Federal/e-CAC ou consultas SEFAZ DF-e com cálculo assistido de IBS/CBS (LC 214/2025).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => exportarConciliacaoCsv(lote, itensFiltrados)}
            disabled={itensFiltrados.length === 0}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold rounded-lg border border-slate-700 flex items-center gap-1.5 transition"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>Exportar Planilha (.CSV)</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={itensFiltrados.length === 0}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold rounded-lg border border-slate-700 flex items-center gap-1.5 transition"
          >
            <Printer className="w-3.5 h-3.5 text-slate-300" />
            <span>Relatório PDF</span>
          </button>

          {firebaseUser ? (
            <button
              type="button"
              onClick={() => void handleSalvarLoteFirestore()}
              disabled={salvandoLote || Boolean(loteHistoricoAtivo) || itens.length === 0}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{salvandoLote ? 'Gravando...' : 'Salvar Lote no Firebase'}</span>
            </button>
          ) : (
            onLoginGoogle && (
              <button
                type="button"
                onClick={() => void onLoginGoogle()}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Entrar com Google</span>
              </button>
            )
          )}
        </div>
      </div>

      {erroOperacao && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{erroOperacao}</span>
        </div>
      )}

      {mensagemSucesso && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 font-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{mensagemSucesso}</span>
          </div>
          {loteHistoricoAtivo && (
            <button
              type="button"
              onClick={() => {
                setLoteHistoricoAtivo(null);
                setMensagemSucesso(null);
              }}
              className="text-xs font-semibold text-emerald-800 underline shrink-0"
            >
              Voltar para Apuração Atual
            </button>
          )}
        </div>
      )}

      {/* Camada 1: Entrada Oficial de Dados */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white p-5 rounded-xl border border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Camada 1 — Importação Assistida da Base Oficial
              </h2>
              <p className="text-xs text-slate-500">
                Envie XMLs (NF-e / CT-e / NF3e / NFCom / NFS-e), SPED EFD (.txt) ou relatórios CSV/JSON do e-CAC e Receita Federal.
              </p>
            </div>
            {docsOficiais.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDocsOficiais([]);
                  setFontesOficiais([]);
                  setLoteHistoricoAtivo(null);
                }}
                className="text-xs text-rose-700 hover:underline font-medium shrink-0"
              >
                Limpar Base Oficial
              </button>
            )}
          </div>

          <div className="border-2 border-dashed border-slate-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 transition relative">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div className="text-xs">
                <p className="font-semibold text-slate-900">
                  {importandoOficial
                    ? 'Processando arquivos oficiais...'
                    : 'Clique ou arraste arquivos XML, SPED (.txt), CSV ou JSON'}
                </p>
                <p className="text-slate-500 mt-0.5">
                  {docsOficiais.length > 0
                    ? `${docsOficiais.length} documento(s) oficial(is) carregado(s) · ${fontesOficiais.join(', ')}`
                    : 'Nenhum arquivo oficial carregado ainda nesta sessão'}
                </p>
              </div>
            </div>
            <span className="px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg shrink-0 text-center">
              Selecionar Arquivos
            </span>
            <input
              type="file"
              multiple
              accept=".xml,.txt,.csv,.json"
              onChange={handleImportarArquivosOficiais}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </div>
        </div>

        <div className="lg:col-span-5 bg-white p-5 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Sincronização SEFAZ DF-e (Backend A1)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {a1AtivoServidor
                  ? 'Certificado A1 carregado com segurança na memória do servidor.'
                  : 'Requer Certificado Digital A1 (.pfx) carregado na memória do backend.'}
              </p>
            </div>
            <KeyRound
              className={`w-5 h-5 shrink-0 ${
                a1AtivoServidor ? 'text-emerald-600' : 'text-slate-400'
              }`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <select
              value={ambienteDfe}
              onChange={e => setAmbienteDfe(e.target.value === '1' ? '1' : '2')}
              className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white text-slate-800"
            >
              <option value="2">Homologação</option>
              <option value="1">Produção</option>
            </select>

            <button
              type="button"
              onClick={() => void handleSincronizarDfeBackend()}
              disabled={sincronizandoDfe || !firebaseUser || !a1AtivoServidor}
              className="flex-1 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition"
            >
              <Radio className={`w-3.5 h-3.5 ${sincronizandoDfe ? 'animate-spin' : ''}`} />
              <span>{sincronizandoDfe ? 'Sincronizando...' : 'Consultar DF-e (SEFAZ)'}</span>
            </button>

            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('certificado')}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg border border-slate-200 transition"
              >
                Gerenciar A1
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Área Imprimível (Painel de Competência + Resumo + Grade) */}
      <div id="conciliacao-print-area" className="space-y-6">
        {/* 1. Painel de Competência e Resumo */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">Empresa / CNPJ</label>
              <select
                value={empresaSelecionadaId}
                onChange={e => {
                  setLoteHistoricoAtivo(null);
                  setEmpresaSelecionadaId(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-900"
              >
                {empresasDisponiveis.map(emp => (
                  <option key={emp.id} value={emp.id}>
                    {emp.nomeFantasia || emp.razaoSocial} · {emp.cnpj}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">Competência (Mês/Ano)</label>
                <label className="flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={considerarTodosPeriodos}
                    onChange={e => {
                      setLoteHistoricoAtivo(null);
                      setConsiderarTodosPeriodos(e.target.checked);
                    }}
                  />
                  <span>Todos os períodos</span>
                </label>
              </div>
              <input
                type="month"
                value={competencia}
                disabled={considerarTodosPeriodos}
                onChange={e => {
                  setLoteHistoricoAtivo(null);
                  setCompetencia(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">Regime Tributário</label>
              <select
                value={regimeFiltro}
                onChange={e => {
                  setLoteHistoricoAtivo(null);
                  setRegimeFiltro(e.target.value as RegimeTributario);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-900"
              >
                <option value="LUCRO_REAL">Lucro Real (Não-Cumulativo)</option>
                <option value="LUCRO_PRESUMIDO">Lucro Presumido</option>
                <option value="SIMPLES_NACIONAL">Simples Nacional</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">
                Reforma LC 214 ({aliquotasReforma.aliquotaIbs.toFixed(2)}% IBS ·{' '}
                {aliquotasReforma.aliquotaCbs.toFixed(2)}% CBS)
              </label>
              <select
                value={anoReforma}
                onChange={e => {
                  setLoteHistoricoAtivo(null);
                  setAnoReforma(Number(e.target.value));
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-900"
              >
                {[2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033].map(ano => (
                  <option key={ano} value={ano}>
                    Transição {ano}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 4 KPIs Executivos */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <span className="text-xs font-medium text-slate-500 block">Total Base Interna (ERP)</span>
              <span className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1 block">
                {formatBRL(lote.totalInterno)}
              </span>
              <span className="text-[11px] text-slate-500 mt-1 block tabular-nums">
                {lote.qtdConciliados + lote.qtdDivergentes + lote.qtdSoInterna} nota(s) no ERP
              </span>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <span className="text-xs font-medium text-slate-500 block">
                Total Base Oficial / Importada
              </span>
              <span className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1 block">
                {formatBRL(lote.totalOficial)}
              </span>
              <span className="text-[11px] text-slate-500 mt-1 block tabular-nums">
                {lote.qtdConciliados + lote.qtdDivergentes + lote.qtdSoOficial} documento(s) oficial(is)
              </span>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <span className="text-xs font-medium text-slate-500 block">Diferença Líquida (R$)</span>
              <span
                className={`text-xl font-bold font-mono tabular-nums mt-1 block ${
                  Math.abs(lote.diferencaValor) > 0.05 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {formatBRL(lote.diferencaValor)}
              </span>
              <span className="text-[11px] text-slate-500 mt-1 block">
                Interno menos Oficial
              </span>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
              <span className="text-xs font-medium text-slate-500 block">Qtd. de Divergências</span>
              <span
                className={`text-xl font-bold font-mono tabular-nums mt-1 block ${
                  totalDivergencias > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {totalDivergencias}
              </span>
              <span className="text-[11px] text-slate-500 mt-1 block tabular-nums">
                {lote.qtdConciliados} conciliado(s) · {lote.qtdDivergentes} valor/alíquota
              </span>
            </div>
          </div>

          {/* Resumo Tributário ICMS + IBS/CBS */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs text-slate-600 tabular-nums">
            <div>
              <span className="font-semibold text-slate-800">ICMS:</span> ERP{' '}
              <span className="font-mono">{formatBRL(lote.totalIcmsInterno)}</span> vs Oficial{' '}
              <span className="font-mono">{formatBRL(lote.totalIcmsOficial)}</span>
            </div>
            <div>
              <span className="font-semibold text-slate-800">IBS (LC 214):</span> ERP{' '}
              <span className="font-mono">{formatBRL(lote.totalIbsInterno)}</span> vs Oficial{' '}
              <span className="font-mono">{formatBRL(lote.totalIbsOficial)}</span>
            </div>
            <div>
              <span className="font-semibold text-slate-800">CBS (LC 214):</span> ERP{' '}
              <span className="font-mono">{formatBRL(lote.totalCbsInterno)}</span> vs Oficial{' '}
              <span className="font-mono">{formatBRL(lote.totalCbsOficial)}</span>
            </div>
          </div>
        </div>

        {/* 2. Grade de Conciliação */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'TODOS', label: `Todos (${itens.length})` },
                  { id: 'CONCILIADO', label: `Conciliado (${lote.qtdConciliados})` },
                  {
                    id: 'DIVERGENCIA_VALOR_ALIQUOTA',
                    label: `Divergência (${lote.qtdDivergentes})`
                  },
                  { id: 'SO_BASE_INTERNA', label: `Só Base Interna (${lote.qtdSoInterna})` },
                  { id: 'SO_BASE_OFICIAL', label: `Só Base Oficial (${lote.qtdSoOficial})` }
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFiltro(tab.id)}
                  className={`px-3 py-1.5 rounded-lg font-medium border transition ${
                    statusFiltro === tab.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={buscaTexto}
                onChange={e => setBuscaTexto(e.target.value)}
                placeholder="Buscar chave, nota, emitente ou CFOP..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {itensFiltrados.length === 0 ? (
            <div className="p-10 text-center space-y-2 text-slate-500">
              <FileSpreadsheet className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">
                Nenhum documento encontrado para os filtros selecionados
              </p>
              <p className="text-xs max-w-md mx-auto">
                Importe XMLs, arquivos SPED EFD ou relatórios CSV na Camada 1 acima, ou ajuste o filtro de competência e status.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-4">Nota / Chave</th>
                    <th className="py-3 px-3">Emissão · Emitente</th>
                    <th className="py-3 px-3">CFOP / CST</th>
                    <th className="py-3 px-3 text-right">Base Interna</th>
                    <th className="py-3 px-3 text-right">Base Oficial</th>
                    <th className="py-3 px-3 text-right">IBS + CBS</th>
                    <th className="py-3 px-3 text-right">Diferença</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {itensFiltrados.map(item => {
                    const meta = STATUS_META[item.statusConciliacao];
                    const ibsCbs = item.ibsInterno + item.cbsInterno || item.ibsOficial + item.cbsOficial;
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setItemSelecionado(item)}
                        className="hover:bg-slate-50 cursor-pointer transition"
                      >
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900 font-mono tabular-nums">
                            {item.tipoDocumento} {item.numero}/{item.serie}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate max-w-[190px]">
                            {item.chaveAcesso || 'Sem chave de acesso'}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="text-slate-900 font-medium truncate max-w-[220px]">
                            {item.emitenteRazao}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {item.dataEmissao} · {item.emitenteCnpj || 'CNPJ N/D'}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top font-mono text-[11px] text-slate-700 tabular-nums">
                          <div>
                            ERP: {item.cfopInterno || '—'} · {item.cstInterno || '—'}
                          </div>
                          <div className="text-slate-500">
                            Ofi: {item.cfopOficial || '—'} · {item.cstOficial || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-900">
                          {formatBRL(item.valorTotalInterno)}
                        </td>
                        <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-900">
                          {formatBRL(item.valorTotalOficial)}
                        </td>
                        <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-700">
                          {formatBRL(ibsCbs)}
                        </td>
                        <td
                          className={`py-3 px-3 align-top text-right font-mono font-semibold tabular-nums ${
                            Math.abs(item.diferencaTotal) > 0.05
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {formatBRL(item.diferencaTotal)}
                        </td>
                        <td className="py-3 px-4 align-top">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${meta.badgeClass}`}
                          >
                            {meta.shortLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Histórico de Lotes Salvos no Firestore */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Histórico de Apurações Salvas (Firebase Firestore)
            </h3>
          </div>
          {carregandoHistorico && (
            <span className="text-xs text-slate-500">Carregando histórico...</span>
          )}
        </div>

        {!firebaseUser ? (
          <p className="text-xs text-slate-500">
            Autentique-se com sua conta Google para consultar e gravar lotes históricos de conciliação na nuvem.
          </p>
        ) : lotesSalvos.length === 0 ? (
          <p className="text-xs text-slate-500">
            Nenhum lote de conciliação salvo no Firebase ainda. Execute um cruzamento acima e clique em &ldquo;Salvar Lote no Firebase&rdquo;.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {lotesSalvos.map(hist => {
              const ativo = loteHistoricoAtivo?.lote.id === hist.id;
              return (
                <div
                  key={hist.id}
                  className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 text-xs ${
                    ativo ? 'bg-emerald-50/50 border-emerald-400' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 font-mono">
                        {hist.competencia} · {hist.cnpj}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Reforma {hist.anoReforma}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 truncate mt-0.5">{hist.fonteOficial}</p>
                    <div className="mt-2 font-mono text-[11px] text-slate-800 tabular-nums">
                      Interno: {formatBRL(hist.totalInterno)} · Oficial: {formatBRL(hist.totalOficial)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {hist.qtdConciliados} conciliado(s) ·{' '}
                      {hist.qtdDivergentes + hist.qtdSoInterna + hist.qtdSoOficial} divergência(s)
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => void handleAbrirLoteHistorico(hist)}
                      className="px-2.5 py-1 rounded bg-white hover:bg-slate-100 border border-slate-300 font-semibold text-slate-800 transition"
                    >
                      {ativo ? 'Em Visualização' : 'Abrir Lote'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExcluirLoteHistorico(hist.id)}
                      className="p-1 text-slate-400 hover:text-rose-600 rounded transition"
                      title="Excluir lote salvo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Modal Lateral: Trilha de Auditoria Campo a Campo */}
      {itemSelecionado && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-end">
          <div className="bg-white w-full max-w-2xl h-full overflow-y-auto p-6 shadow-xl border-l border-slate-200 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <span className="text-xs font-semibold text-slate-500">
                  Trilha de Auditoria · Comparativo Campo a Campo
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-0.5 font-mono">
                  {itemSelecionado.tipoDocumento} {itemSelecionado.numero}/{itemSelecionado.serie}
                </h3>
                <p className="text-xs text-slate-500 font-mono break-all mt-1">
                  Chave: {itemSelecionado.chaveAcesso || 'Não informada'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setItemSelecionado(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block">Emitente</span>
                <strong className="text-slate-900">{itemSelecionado.emitenteRazao}</strong>
                <div className="font-mono text-slate-600 mt-0.5">
                  {itemSelecionado.emitenteCnpj || '—'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block">Status da Conciliação</span>
                <span
                  className={`inline-block mt-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                    STATUS_META[itemSelecionado.statusConciliacao].badgeClass
                  }`}
                >
                  {STATUS_META[itemSelecionado.statusConciliacao].label}
                </span>
              </div>
            </div>

            {/* Comparativo Lado a Lado */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3">Campo Fiscal</th>
                    <th className="py-2.5 px-3 text-right">Base Interna (ERP)</th>
                    <th className="py-2.5 px-3 text-right">Base Oficial</th>
                    <th className="py-2.5 px-3 text-right">Diferença</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                  {[
                    {
                      campo: 'Valor Total (R$)',
                      interno: formatBRL(itemSelecionado.valorTotalInterno),
                      oficial: formatBRL(itemSelecionado.valorTotalOficial),
                      diff: formatBRL(itemSelecionado.diferencaTotal),
                      alerta: Math.abs(itemSelecionado.diferencaTotal) > 0.05
                    },
                    {
                      campo: 'Base de Cálculo (R$)',
                      interno: formatBRL(itemSelecionado.baseCalculoInterna),
                      oficial: formatBRL(itemSelecionado.baseCalculoOficial),
                      diff: formatBRL(
                        itemSelecionado.baseCalculoInterna - itemSelecionado.baseCalculoOficial
                      ),
                      alerta:
                        Math.abs(
                          itemSelecionado.baseCalculoInterna - itemSelecionado.baseCalculoOficial
                        ) > 0.05
                    },
                    {
                      campo: 'CFOP',
                      interno: itemSelecionado.cfopInterno || '—',
                      oficial: itemSelecionado.cfopOficial || '—',
                      diff:
                        itemSelecionado.cfopInterno &&
                        itemSelecionado.cfopOficial &&
                        itemSelecionado.cfopInterno !== itemSelecionado.cfopOficial
                          ? 'Divergente'
                          : 'OK',
                      alerta:
                        Boolean(itemSelecionado.cfopInterno && itemSelecionado.cfopOficial) &&
                        itemSelecionado.cfopInterno !== itemSelecionado.cfopOficial
                    },
                    {
                      campo: 'CST / CSOSN',
                      interno: itemSelecionado.cstInterno || '—',
                      oficial: itemSelecionado.cstOficial || '—',
                      diff:
                        itemSelecionado.cstInterno &&
                        itemSelecionado.cstOficial &&
                        itemSelecionado.cstInterno !== itemSelecionado.cstOficial
                          ? 'Divergente'
                          : 'OK',
                      alerta:
                        Boolean(itemSelecionado.cstInterno && itemSelecionado.cstOficial) &&
                        itemSelecionado.cstInterno !== itemSelecionado.cstOficial
                    },
                    {
                      campo: 'ICMS',
                      interno: formatBRL(itemSelecionado.icmsInterno),
                      oficial: formatBRL(itemSelecionado.icmsOficial),
                      diff: formatBRL(itemSelecionado.icmsInterno - itemSelecionado.icmsOficial),
                      alerta:
                        Math.abs(itemSelecionado.icmsInterno - itemSelecionado.icmsOficial) > 0.05
                    },
                    {
                      campo: 'IPI',
                      interno: formatBRL(itemSelecionado.ipiInterno),
                      oficial: formatBRL(itemSelecionado.ipiOficial),
                      diff: formatBRL(itemSelecionado.ipiInterno - itemSelecionado.ipiOficial),
                      alerta:
                        Math.abs(itemSelecionado.ipiInterno - itemSelecionado.ipiOficial) > 0.05
                    },
                    {
                      campo: 'PIS',
                      interno: formatBRL(itemSelecionado.pisInterno),
                      oficial: formatBRL(itemSelecionado.pisOficial),
                      diff: formatBRL(itemSelecionado.pisInterno - itemSelecionado.pisOficial),
                      alerta:
                        Math.abs(itemSelecionado.pisInterno - itemSelecionado.pisOficial) > 0.05
                    },
                    {
                      campo: 'COFINS',
                      interno: formatBRL(itemSelecionado.cofinsInterno),
                      oficial: formatBRL(itemSelecionado.cofinsOficial),
                      diff: formatBRL(itemSelecionado.cofinsInterno - itemSelecionado.cofinsOficial),
                      alerta:
                        Math.abs(itemSelecionado.cofinsInterno - itemSelecionado.cofinsOficial) > 0.05
                    },
                    {
                      campo: 'IBS (LC 214/2025)',
                      interno: formatBRL(itemSelecionado.ibsInterno),
                      oficial: formatBRL(itemSelecionado.ibsOficial),
                      diff: formatBRL(itemSelecionado.ibsInterno - itemSelecionado.ibsOficial),
                      alerta:
                        Math.abs(itemSelecionado.ibsInterno - itemSelecionado.ibsOficial) > 0.05
                    },
                    {
                      campo: 'CBS (LC 214/2025)',
                      interno: formatBRL(itemSelecionado.cbsInterno),
                      oficial: formatBRL(itemSelecionado.cbsOficial),
                      diff: formatBRL(itemSelecionado.cbsInterno - itemSelecionado.cbsOficial),
                      alerta:
                        Math.abs(itemSelecionado.cbsInterno - itemSelecionado.cbsOficial) > 0.05
                    }
                  ].map(row => (
                    <tr key={row.campo} className={row.alerta ? 'bg-amber-50/40' : ''}>
                      <td className="py-2.5 px-3 font-sans font-medium text-slate-800">
                        {row.campo}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-900">{row.interno}</td>
                      <td className="py-2.5 px-3 text-right text-slate-900">{row.oficial}</td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold ${
                          row.alerta ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {row.diff}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-900">Divergências Identificadas</h4>
              {itemSelecionado.divergencias.length === 0 ? (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  Nenhuma divergência detectada entre a base interna do ERP e a base oficial.
                </div>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {itemSelecionado.divergencias.map((div, idx) => (
                    <li
                      key={idx}
                      className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950"
                    >
                      {div}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
