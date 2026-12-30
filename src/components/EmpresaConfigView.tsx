import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { Empresa } from '../types/fiscal';
import {
  compactarLogotipoParaFirestore,
  EMPRESA_LIMITS,
  EmpresaFirestoreRecord,
  gerarIdEmpresaValido,
  isEmpresaDemo,
  VERSAO_TERMO_MARKETING_LGPD
} from '../services/empresaFirebaseService';
import {
  Building2,
  Upload,
  CheckCircle2,
  Save,
  RotateCcw,
  Image,
  Trash2,
  MapPin,
  FileCheck,
  ShieldCheck,
  Percent,
  Mail,
  Phone,
  Printer,
  Cloud,
  LogIn,
  LogOut,
  PlusCircle,
  RefreshCw,
  AlertCircle,
  Check,
  HardDrive
} from 'lucide-react';

interface EmpresaConfigViewProps {
  empresa: Empresa;
  setEmpresa: React.Dispatch<React.SetStateAction<Empresa>>;
  onSave?: (empresaAtualizada: Empresa) => void;
  onNavigate?: (tab: any) => void;
  authReady?: boolean;
  firebaseUser?: FirebaseUser | null;
  empresasNuvem?: EmpresaFirestoreRecord[];
  carregandoEmpresasNuvem?: boolean;
  erroFirebase?: string | null;
  onLoginGoogle?: () => Promise<void>;
  onLogoutFirebase?: () => Promise<void>;
  onSaveNuvem?: (empresa: Empresa, forcarNovoRegistro?: boolean) => Promise<EmpresaFirestoreRecord | null>;
  onDeleteNuvem?: (empresaId: string) => Promise<void>;
  onReloadNuvem?: () => Promise<void>;
}

export const EmpresaConfigView: React.FC<EmpresaConfigViewProps> = ({
  empresa,
  setEmpresa,
  onSave,
  onNavigate,
  authReady = false,
  firebaseUser = null,
  empresasNuvem = [],
  carregandoEmpresasNuvem = false,
  erroFirebase = null,
  onLoginGoogle,
  onLogoutFirebase,
  onSaveNuvem,
  onDeleteNuvem,
  onReloadNuvem
}) => {
  const [formData, setFormData] = useState<Empresa>({ ...empresa });
  const [salvoFeedback, setSalvoFeedback] = useState(false);
  const [salvoNuvemFeedback, setSalvoNuvemFeedback] = useState<string | null>(null);
  const [erroLocal, setErroLocal] = useState<string | null>(null);
  const [salvandoNuvem, setSalvandoNuvem] = useState(false);
  const [confirmandoExclusaoId, setConfirmandoExclusaoId] = useState<string | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | undefined>(empresa.logotipoUrl);

  const ehEmpresaDemo = isEmpresaDemo(formData);
  const cadastroVazio = !formData.cnpj?.trim() && !formData.razaoSocial?.trim();
  const empresaAtivaSincronizada = firebaseUser
    ? empresasNuvem.find(item => item.id === formData.id && item.ownerId === firebaseUser.uid)
    : undefined;

  useEffect(() => {
    setFormData({ ...empresa });
    setLogoPreview(empresa.logotipoUrl);
  }, [empresa]);

  const handleChange = (field: keyof Empresa, value: any) => {
    setErroLocal(null);
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  // Formatação de CNPJ em tempo real
  const formatarCnpj = (valor: string) => {
    const limpo = valor.replace(/\D/g, '').slice(0, 14);
    if (limpo.length <= 2) return limpo;
    if (limpo.length <= 5) return `${limpo.slice(0, 2)}.${limpo.slice(2)}`;
    if (limpo.length <= 8) return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5)}`;
    if (limpo.length <= 12) return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5, 8)}/${limpo.slice(8)}`;
    return `${limpo.slice(0, 2)}.${limpo.slice(2, 5)}.${limpo.slice(5, 8)}/${limpo.slice(8, 12)}-${limpo.slice(12, 14)}`;
  };

  // Upload do Logotipo com compactação automática para compatibilidade com Firestore (< 1 MB)
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErroLocal(null);

    if (file.size > 5 * 1024 * 1024) {
      setErroLocal('O arquivo de imagem deve ter no máximo 5 MB.');
      return;
    }

    try {
      const logoCompactado = await compactarLogotipoParaFirestore(file);
      setLogoPreview(logoCompactado);
      setFormData(prev => ({ ...prev, logotipoUrl: logoCompactado }));
    } catch (err) {
      setErroLocal(err instanceof Error ? err.message : 'Falha ao processar o logotipo.');
    }
  };

  const handleRemoverLogo = () => {
    setLogoPreview(undefined);
    setFormData(prev => ({ ...prev, logotipoUrl: undefined }));
  };

  const handleNovaEmpresa = () => {
    setErroLocal(null);
    setSalvoNuvemFeedback(null);
    const nova: Empresa = {
      id: gerarIdEmpresaValido(`EMP-${Date.now()}`),
      cnpj: '',
      razaoSocial: '',
      nomeFantasia: '',
      inscricaoEstadual: '',
      inscricaoMunicipal: '',
      uf: 'SP',
      municipio: '',
      codigoMunicipioIBGE: '3550308',
      regimeTributario: 'LUCRO_REAL',
      cnae: '',
      perfilSped: 'A',
      dataInicioAtividades: new Date().toISOString().slice(0, 10),
      aliquotaIcmsPadrao: 18,
      aproveitamentoCreditoInsumos: 100,
      consentimentoMarketing: false
    };
    setFormData(nova);
    setLogoPreview(undefined);
  };

  const handleSelecionarEmpresaNuvem = (emp: EmpresaFirestoreRecord) => {
    setErroLocal(null);
    setSalvoNuvemFeedback(null);
    setEmpresa(emp);
    if (onSave) {
      onSave(emp);
    }
  };

  const handleToggleConsentimentoMarketing = (autorizado: boolean) => {
    setErroLocal(null);
    setFormData(prev => ({
      ...prev,
      consentimentoMarketing: autorizado,
      consentimentoMarketingEm: new Date().toISOString(),
      consentimentoMarketingVersao: VERSAO_TERMO_MARKETING_LGPD
    }));
  };

  const handleSalvarApenasNuvem = async (comoNovo = false) => {
    if (!onSaveNuvem || !firebaseUser) return;
    if (isEmpresaDemo(formData)) {
      setErroLocal(
        'Os dados de exemplo (Modo Demonstração) não podem ser salvos no Firebase. Clique em "Nova Empresa" ou preencha o CNPJ e a Razão Social reais.'
      );
      return;
    }
    setErroLocal(null);
    setSalvoNuvemFeedback(null);
    setSalvandoNuvem(true);
    try {
      const salvo = await onSaveNuvem(formData, comoNovo);
      if (salvo) {
        setFormData(salvo);
        setLogoPreview(salvo.logotipoUrl);
        setSalvoNuvemFeedback(
          comoNovo
            ? 'Nova empresa cadastrada no Firebase com sucesso!'
            : 'Cadastro e consentimento LGPD sincronizados no Firebase com sucesso!'
        );
        setTimeout(() => setSalvoNuvemFeedback(null), 3500);
      }
    } catch (err) {
      setErroLocal(err instanceof Error ? err.message : 'Erro ao salvar empresa no Firebase.');
    } finally {
      setSalvandoNuvem(false);
    }
  };

  const handleConfirmarExclusao = async (empresaId: string) => {
    if (!onDeleteNuvem) return;
    setErroLocal(null);
    try {
      await onDeleteNuvem(empresaId);
      setConfirmandoExclusaoId(null);
    } catch (err) {
      setErroLocal(err instanceof Error ? err.message : 'Erro ao excluir empresa do Firebase.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroLocal(null);
    setEmpresa(formData);
    if (onSave) {
      onSave(formData);
    }
    setSalvoFeedback(true);
    setTimeout(() => setSalvoFeedback(false), 3000);

    if (firebaseUser && onSaveNuvem) {
      if (isEmpresaDemo(formData)) {
        setErroLocal(
          'Alteração salva apenas localmente. Os dados de demonstração não são enviados ao Firebase — clique em "Nova Empresa" ou informe seu CNPJ/Razão Social reais.'
        );
        return;
      }
      await handleSalvarApenasNuvem(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner de Cabeçalho */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 p-6 sm:p-8 rounded-2xl text-white shadow-lg border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-blue-500/20 text-blue-300 rounded-full text-xs font-bold uppercase tracking-wider border border-blue-500/30">
            <Building2 className="w-3.5 h-3.5" />
            Configuração da Empresa Licenciada
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white flex items-center gap-2.5">
            <span>Cadastro da Empresa</span>
          </h1>
          <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
            Configure os dados fiscais, endereço, regime tributário e identidade visual da empresa compradora deste aplicativo. Todos os relatórios, XMLs, livros de escrituração SPED e declarações fiscais utilizarão estes dados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('certificado')}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl text-xs flex items-center gap-2 transition border border-slate-600"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Vincular Certificado</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl text-xs flex items-center gap-2 transition border border-slate-600"
            title="Imprimir Ficha Cadastral da Empresa"
          >
            <Printer className="w-4 h-4 text-slate-400" />
            <span>Ficha Cadastral</span>
          </button>
        </div>
      </div>

      {/* Painel de Cadastros na Nuvem (Firebase Firestore) */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5 text-amber-600" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">
                Cadastro de Empresas na Nuvem (Firebase Firestore)
              </h3>
              <p className="text-xs text-slate-500">
                Apenas o <strong>cadastro da empresa</strong> e o <strong>estado da assinatura</strong> sincronizam na nuvem (conta Google/Firebase), enquanto os <strong>XMLs e o banco interno permanecem locais</strong> no navegador/dispositivo.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!authReady ? (
              <span className="text-xs text-slate-500">Verificando sessão...</span>
            ) : firebaseUser ? (
              <>
                <span
                  className="text-xs font-semibold text-slate-700 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 flex items-center gap-1.5"
                  title={`Sessão Google autenticada (UID isolado): ${firebaseUser.uid}`}
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  <span>{firebaseUser.email || firebaseUser.displayName}</span>
                </span>
                <span
                  className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border ${
                    ehEmpresaDemo
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : empresaAtivaSincronizada
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : cadastroVazio
                      ? 'bg-slate-50 text-slate-600 border-slate-200'
                      : 'bg-blue-50 text-blue-800 border-blue-200'
                  }`}
                >
                  {ehEmpresaDemo
                    ? 'Demo local (não sincronizada)'
                    : empresaAtivaSincronizada
                    ? `Sincronizada · ${empresaAtivaSincronizada.id}`
                    : cadastroVazio
                    ? 'Formulário em branco (local)'
                    : `Novo cadastro local · ${formData.id}`}
                </span>
                <button
                  type="button"
                  onClick={handleNovaEmpresa}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 transition"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>Nova Empresa</span>
                </button>
                {onReloadNuvem && (
                  <button
                    type="button"
                    onClick={onReloadNuvem}
                    disabled={carregandoEmpresasNuvem}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg border border-slate-300 flex items-center gap-1.5 transition"
                    title="Atualizar lista do Firebase"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${carregandoEmpresasNuvem ? 'animate-spin' : ''}`} />
                    <span>Atualizar</span>
                  </button>
                )}
                {onLogoutFirebase && (
                  <button
                    type="button"
                    onClick={onLogoutFirebase}
                    className="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold rounded-lg border border-rose-200 flex items-center gap-1.5 transition"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sair</span>
                  </button>
                )}
              </>
            ) : (
              onLoginGoogle && (
                <button
                  type="button"
                  onClick={onLoginGoogle}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl flex items-center gap-2 shadow-sm transition"
                >
                  <LogIn className="w-4 h-4 text-emerald-400" />
                  <span>Entrar com Google (Sincronizar Cadastro)</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Faixa de separação explícita: Nuvem vs. Local */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/60 border border-amber-200/80 text-amber-950">
            <Cloud className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              <strong>Nuvem (Firebase / Google):</strong> armazena somente ficha cadastral, parâmetros tributários, consentimento LGPD e assinatura/teste — isolados por conta (<code>ownerId</code>).
            </span>
          </div>
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
            <HardDrive className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            <span>
              <strong>Local (Dispositivo / Navegador):</strong> XMLs das notas fiscais, itens detalhados e o banco interno ficam exclusivamente neste navegador/dispositivo, com backup manual <code>.json</code>.
            </span>
          </div>
        </div>

        {ehEmpresaDemo && (
          <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Modo Demonstração (Dados de Exemplo):</strong> <em>{formData.razaoSocial}</em> ({formData.cnpj}) é apenas um preenchimento ilustrativo e <strong>não será gravado por engano no Firebase</strong>.
              </span>
            </div>
            <button
              type="button"
              onClick={handleNovaEmpresa}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg shrink-0 flex items-center gap-1.5 transition"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Cadastrar Minha Empresa</span>
            </button>
          </div>
        )}

        {(erroLocal || erroFirebase) && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{erroLocal || erroFirebase}</span>
          </div>
        )}

        {salvoNuvemFeedback && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{salvoNuvemFeedback}</span>
          </div>
        )}

        {firebaseUser && (
          <div className="space-y-3">
            {carregandoEmpresasNuvem ? (
              <div className="text-xs text-slate-500 py-3">
                Carregando empresas vinculadas à sua conta Google...
              </div>
            ) : empresasNuvem.length === 0 ? (
              <div className="p-4 bg-slate-50 border border-dashed border-slate-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  {ehEmpresaDemo
                    ? 'Nenhuma empresa vinculada à sua conta ainda. Clique em "Nova Empresa" para informar seu CNPJ e Razão Social reais antes de salvar no Firebase.'
                    : 'Nenhuma empresa salva no Firebase ainda. Revise os dados abaixo e salve para gravar apenas o cadastro na nuvem.'}
                </div>
                <button
                  type="button"
                  onClick={() => (ehEmpresaDemo ? handleNovaEmpresa() : handleSalvarApenasNuvem(false))}
                  disabled={salvandoNuvem}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shrink-0 transition"
                >
                  {ehEmpresaDemo
                    ? 'Criar Cadastro Real'
                    : salvandoNuvem
                    ? 'Salvando...'
                    : 'Salvar Cadastro no Firebase'}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {empresasNuvem.map(item => {
                  const ativa = item.id === formData.id;
                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-xl border transition flex flex-col justify-between gap-3 ${
                        ativa
                          ? 'bg-emerald-50/70 border-emerald-400 shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-xs text-slate-900 line-clamp-1">
                            {item.nomeFantasia || item.razaoSocial}
                          </div>
                          {ativa && (
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300 shrink-0 flex items-center gap-1">
                              <Check className="w-3 h-3" />
                              Ativa
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 line-clamp-1">
                          {item.razaoSocial}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {item.cnpj} • {item.municipio}/{item.uf}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => handleSelecionarEmpresaNuvem(item)}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition ${
                            ativa
                              ? 'bg-emerald-600 text-white'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                          }`}
                        >
                          {ativa ? 'Em Edição' : 'Selecionar'}
                        </button>

                        {confirmandoExclusaoId === item.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleConfirmarExclusao(item.id)}
                              className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold rounded-lg transition"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmandoExclusaoId(null)}
                              className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-semibold rounded-lg transition"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmandoExclusaoId(item.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition"
                            title="Excluir cadastro do Firebase"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Formulário Principal */}
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Bloco 1: Identidade Visual & Logotipo */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3 border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center font-bold">
                <Image className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Logotipo da Empresa</h3>
                <p className="text-xs text-slate-500">Personalize a identidade visual exibida no menu lateral e nos relatórios DANFE</p>
              </div>
            </div>
            {logoPreview && (
              <button
                type="button"
                onClick={handleRemoverLogo}
                className="text-xs text-rose-600 hover:text-rose-800 font-semibold flex items-center gap-1 hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remover Logo
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6 pt-2">
            <div className="w-32 h-32 rounded-2xl bg-slate-50 border-2 border-dashed border-slate-300 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-2 relative group">
              {logoPreview ? (
                <img
                  src={logoPreview}
                  alt="Logotipo da Empresa"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="text-center p-3 text-slate-400">
                  <Building2 className="w-8 h-8 mx-auto mb-1 text-slate-300" />
                  <span className="text-[11px] font-medium block leading-tight">Sem logotipo configurado</span>
                </div>
              )}
            </div>

            <div className="space-y-2 flex-1">
              <label className="block text-xs font-bold text-slate-700">
                Selecione o arquivo do Logotipo (PNG, JPG, SVG ou WebP):
              </label>
              <div className="flex items-center gap-3">
                <label className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl cursor-pointer transition flex items-center gap-2 shadow-xs">
                  <Upload className="w-4 h-4" />
                  <span>Escolher Imagem...</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                </label>
                <span className="text-xs text-slate-500">
                  Resolução recomendada: 400x120px ou proporção 1:1.
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                O logotipo é salvo com segurança e exibido instantaneamente no topo do menu lateral e nos cabeçalhos de relatórios exportados.
              </p>
            </div>
          </div>
        </div>

        {/* Bloco 2: Dados Principais e Fiscais */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5 border-b pb-3 border-slate-100">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
              <FileCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Dados Cadastrais Oficiais</h3>
              <p className="text-xs text-slate-500">Informações jurídicas registradas na Receita Federal do Brasil</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <label className="font-bold text-slate-700">Razão Social (Nome Empresarial) *</label>
              <input
                type="text"
                required
                maxLength={EMPRESA_LIMITS.razaoSocialMaxLength}
                value={formData.razaoSocial}
                onChange={e => handleChange('razaoSocial', e.target.value)}
                placeholder="Ex: SILVA & OLIVEIRA COMERCIO LTDA"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Nome Fantasia (Título do Estabelecimento)</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.nomeFantasiaMaxLength}
                value={formData.nomeFantasia}
                onChange={e => handleChange('nomeFantasia', e.target.value)}
                placeholder="Ex: SILVA COMERCIAL"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">CNPJ (Cadastro Nacional da Pessoa Jurídica) *</label>
              <input
                type="text"
                required
                minLength={EMPRESA_LIMITS.cnpjMinLength}
                maxLength={EMPRESA_LIMITS.cnpjMaxLength}
                value={formData.cnpj}
                onChange={e => handleChange('cnpj', formatarCnpj(e.target.value))}
                placeholder="00.000.000/0000-00"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Inscrição Estadual (IE) *</label>
              <input
                type="text"
                required
                maxLength={EMPRESA_LIMITS.inscricaoEstadualMaxLength}
                value={formData.inscricaoEstadual}
                onChange={e => handleChange('inscricaoEstadual', e.target.value)}
                placeholder="Ex: 115.345.678.110"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Inscrição Municipal (IM)</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.inscricaoMunicipalMaxLength}
                value={formData.inscricaoMunicipal || ''}
                onChange={e => handleChange('inscricaoMunicipal', e.target.value)}
                placeholder="Ex: 987.654-3"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-bold text-slate-700">CNAE Principal</label>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('cnae')}
                    className="text-[11px] font-bold text-emerald-600 hover:text-emerald-800 hover:underline flex items-center gap-1"
                  >
                    <span>Consultar Tabela CONCLA / IBGE &rarr;</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.cnaeMaxLength}
                value={formData.cnae}
                onChange={e => handleChange('cnae', e.target.value)}
                placeholder="Ex: 4649-4/08 - Comércio Atacadista"
                className="w-full p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Bloco 3: Endereço & Localização */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5 border-b pb-3 border-slate-100">
            <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center font-bold">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Endereço do Estabelecimento Matriz</h3>
              <p className="text-xs text-slate-500">Localização física para determinação de competência tributária e alíquotas internas</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4 text-xs">
            <div className="md:col-span-2 space-y-1">
              <label className="font-bold text-slate-700">Logradouro (Rua, Avenida, Rodovia)</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.logradouroMaxLength}
                value={formData.logradouro || ''}
                onChange={e => handleChange('logradouro', e.target.value)}
                placeholder="Ex: Avenida Paulista"
                className="w-full p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Número</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.numeroMaxLength}
                value={formData.numero || ''}
                onChange={e => handleChange('numero', e.target.value)}
                placeholder="Ex: 1500"
                className="w-full p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Complemento</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.complementoMaxLength}
                value={formData.complemento || ''}
                onChange={e => handleChange('complemento', e.target.value)}
                placeholder="Ex: Andar 10, Sala 102"
                className="w-full p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Bairro</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.bairroMaxLength}
                value={formData.bairro || ''}
                onChange={e => handleChange('bairro', e.target.value)}
                placeholder="Ex: Bela Vista"
                className="w-full p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Município *</label>
              <input
                type="text"
                required
                maxLength={EMPRESA_LIMITS.municipioMaxLength}
                value={formData.municipio}
                onChange={e => handleChange('municipio', e.target.value)}
                placeholder="Ex: SÃO PAULO"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">UF (Estado) *</label>
              <select
                value={formData.uf}
                onChange={e => handleChange('uf', e.target.value)}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-white"
              >
                {['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'].map(uf => (
                  <option key={uf} value={uf}>{uf}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">CEP</label>
              <input
                type="text"
                maxLength={EMPRESA_LIMITS.cepMaxLength}
                value={formData.cep || ''}
                onChange={e => handleChange('cep', e.target.value)}
                placeholder="00000-000"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Bloco 4: Parâmetros Fiscais & Regime Tributário */}
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5 border-b pb-3 border-slate-100">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center font-bold">
              <Percent className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Parâmetros de Tributação & SPED</h3>
              <p className="text-xs text-slate-500">Defina o enquadramento tributário para cálculo do motor de regras normativo</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <label className="font-bold text-slate-700">Regime Tributário *</label>
              <select
                value={formData.regimeTributario}
                onChange={e => handleChange('regimeTributario', e.target.value as any)}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-white"
              >
                <option value="LUCRO_REAL">Lucro Real (Não-Cumulativo)</option>
                <option value="LUCRO_PRESUMIDO">Lucro Presumido (Cumulativo)</option>
                <option value="SIMPLES_NACIONAL">Simples Nacional (ME / EPP)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Perfil EFD ICMS/IPI (SPED) *</label>
              <select
                value={formData.perfilSped}
                onChange={e => handleChange('perfilSped', e.target.value as any)}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-white"
              >
                <option value="A">Perfil A (Mais Detalhado - Itens C170 Obrigatórios)</option>
                <option value="B">Perfil B (Intermediário - Totalizações por CST/CFOP)</option>
                <option value="C">Perfil C (Simplificado)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Alíquota Interna Padrão de ICMS (%)</label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={100}
                value={formData.aliquotaIcmsPadrao ?? 18}
                onChange={e => handleChange('aliquotaIcmsPadrao', Number(e.target.value))}
                placeholder="18"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Alíquota Padrão IBS — LC 214/2025 (%)</label>
              <input
                type="number"
                step="0.05"
                min={0}
                max={100}
                value={formData.aliquotaIbsPadrao ?? 0.1}
                onChange={e => handleChange('aliquotaIbsPadrao', Number(e.target.value))}
                placeholder="0.10"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Alíquota Padrão CBS — LC 214/2025 (%)</label>
              <input
                type="number"
                step="0.05"
                min={0}
                max={100}
                value={formData.aliquotaCbsPadrao ?? 0.9}
                onChange={e => handleChange('aliquotaCbsPadrao', Number(e.target.value))}
                placeholder="0.90"
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Ano Base Transição Reforma (IBS/CBS)</label>
              <select
                value={formData.anoTransicaoReforma ?? 2026}
                onChange={e => handleChange('anoTransicaoReforma', Number(e.target.value))}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-white"
              >
                {[2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033].map(ano => (
                  <option key={ano} value={ano}>{ano}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">E-mail Corporativo de Contato Fiscal</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="email"
                  maxLength={EMPRESA_LIMITS.emailContatoMaxLength}
                  value={formData.emailContato || ''}
                  onChange={e => handleChange('emailContato', e.target.value)}
                  placeholder="fiscal@empresa.com.br"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Telefone / Ramal do Fiscal</label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  maxLength={EMPRESA_LIMITS.telefoneContatoMaxLength}
                  value={formData.telefoneContato || ''}
                  onChange={e => handleChange('telefoneContato', e.target.value)}
                  placeholder="(11) 3250-8000"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Início das Atividades</label>
              <input
                type="date"
                maxLength={EMPRESA_LIMITS.dataInicioAtividadesMaxLength}
                value={formData.dataInicioAtividades}
                onChange={e => handleChange('dataInicioAtividades', e.target.value)}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Privacidade & Consentimento LGPD (E-mail e Telefone Fiscal) */}
          <div className="pt-4 mt-2 border-t border-slate-100 space-y-2.5">
            <div className="flex items-start gap-2.5 text-xs text-slate-700">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-slate-900">Privacidade e Consentimento Comercial (LGPD)</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  <strong>Uso cadastral/operacional:</strong> o e-mail e o telefone fiscal acima são utilizados estritamente para identificação da empresa, ficha cadastral, relatórios e avisos essenciais da assinatura.
                </p>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer hover:bg-slate-100/70 transition">
              <input
                id="optin-marketing-lgpd"
                type="checkbox"
                checked={Boolean(formData.consentimentoMarketing)}
                onChange={e => handleToggleConsentimentoMarketing(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
              />
              <span className="text-[11px] text-slate-700 leading-relaxed">
                <strong>Autorização opcional para comunicações comerciais/marketing:</strong> aceito receber novidades de produto, conteúdos fiscais e ofertas do TaxAudit PRO pelo e-mail e/ou telefone fiscal informados. Posso revogar este consentimento a qualquer momento desmarcando esta opção.
                <span className="block mt-1 font-mono text-[10px] text-slate-500">
                  {formData.consentimentoMarketing
                    ? `Consentimento concedido${
                        formData.consentimentoMarketingEm
                          ? ` em ${new Date(formData.consentimentoMarketingEm).toLocaleString('pt-BR')}`
                          : ''
                      } · ${formData.consentimentoMarketingVersao || VERSAO_TERMO_MARKETING_LGPD}`
                    : formData.consentimentoMarketingEm
                    ? `Consentimento revogado em ${new Date(formData.consentimentoMarketingEm).toLocaleString('pt-BR')} · ${
                        formData.consentimentoMarketingVersao || VERSAO_TERMO_MARKETING_LGPD
                      } (nenhum envio comercial autorizado)`
                    : 'Status padrão: não autorizado para comunicações comerciais/marketing.'}
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* Barra de Ações & Salvar */}
        <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            {salvoFeedback ? (
              <span className="flex items-center gap-1.5 text-emerald-700 font-bold bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Dados cadastrais da empresa salvos com sucesso!
              </span>
            ) : (
              <span>Os dados salvos serão refletidos imediatamente em todos os módulos e cabeçalhos.</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                setFormData({ ...empresa });
                setLogoPreview(empresa.logotipoUrl);
                setErroLocal(null);
              }}
              className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900 border border-slate-300 rounded-xl hover:bg-slate-100 transition flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Descartar
            </button>

            {firebaseUser && onSaveNuvem && (
              <button
                type="button"
                disabled={salvandoNuvem || ehEmpresaDemo}
                onClick={() => handleSalvarApenasNuvem(true)}
                title={
                  ehEmpresaDemo
                    ? 'Preencha os dados reais da empresa antes de salvar no Firebase'
                    : 'Cria um novo registro de cadastro na nuvem (sem XMLs)'
                }
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center gap-1.5"
              >
                <PlusCircle className="w-3.5 h-3.5 text-emerald-400" />
                <span>Salvar como Nova no Firebase</span>
              </button>
            )}

            <button
              type="submit"
              disabled={salvandoNuvem}
              className="flex-1 sm:flex-initial px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-md transition flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4 text-emerald-200" />
              <span>
                {salvandoNuvem
                  ? 'Salvando no Firebase...'
                  : firebaseUser && !ehEmpresaDemo
                  ? 'Salvar Cadastro (Local + Firebase)'
                  : 'Salvar Dados Localmente'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
