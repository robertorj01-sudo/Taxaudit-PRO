import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { Empresa, CertificadoDigitalInfo, TipoCertificado } from '../types/fiscal';
import {
  KeyRound,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Radio,
  HardDrive,
  Award,
  Info,
  LogIn,
  Trash2,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';

interface CertificadoDigitalViewProps {
  empresa: Empresa;
  certificado: CertificadoDigitalInfo;
  setCertificado: React.Dispatch<React.SetStateAction<CertificadoDigitalInfo>>;
  onSalvar?: (certAtualizado: CertificadoDigitalInfo) => void;
  onNavigate?: (tab: any) => void;
  firebaseUser?: FirebaseUser | null;
  onLoginGoogle?: () => Promise<void>;
  onImportarXmlsDfe?: (xmls: string[]) => number;
}

interface ServerA1StatusResponse {
  sucesso: boolean;
  configurado?: boolean;
  erro?: string;
  metadata?: {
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
  } | null;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export const CertificadoDigitalView: React.FC<CertificadoDigitalViewProps> = ({
  empresa,
  certificado,
  setCertificado,
  onSalvar,
  onNavigate,
  firebaseUser = null,
  onLoginGoogle,
  onImportarXmlsDfe
}) => {
  const [tipoCert, setTipoCert] = useState<TipoCertificado>(certificado.tipo || 'A1');
  const [arquivoSelecionado, setArquivoSelecionado] = useState<File | null>(null);
  const [arquivoNome, setArquivoNome] = useState(certificado.nomeArquivo || '');
  const [arquivoTamanho, setArquivoTamanho] = useState(certificado.tamanhoBytes || 0);
  const [senhaInput, setSenhaInput] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);

  const [enviandoCert, setEnviandoCert] = useState(false);
  const [verificandoVault, setVerificandoVault] = useState(false);
  const [emMemoriaServidor, setEmMemoriaServidor] = useState(false);
  const [expiraSessaoEm, setExpiraSessaoEm] = useState<string | null>(null);

  const [ambienteSefaz, setAmbienteSefaz] = useState<'1' | '2'>('2');
  const [ultimoNsu, setUltimoNsu] = useState('000000000000000');
  const [testandoSefaz, setTestandoSefaz] = useState(false);
  const [resultadoTesteSefaz, setResultadoTesteSefaz] = useState<{
    sucesso: boolean;
    codigoStatus: string;
    motivo: string;
    tempoRespostaMs: number;
    ambiente: string;
    timestamp: string;
    qtdXmlsRetornados: number;
    ultNSU?: string;
    maxNSU?: string;
  } | null>(null);

  const [feedbackSalvo, setFeedbackSalvo] = useState<string | null>(null);
  const [erroCert, setErroCert] = useState<string | null>(null);

  const consultarStatusVault = async () => {
    if (!firebaseUser) {
      setEmMemoriaServidor(false);
      setExpiraSessaoEm(null);
      return;
    }

    setVerificandoVault(true);
    try {
      const token = await firebaseUser.getIdToken();
      const resp = await fetch('/api/certificado/a1/status', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!resp.ok) {
        setEmMemoriaServidor(false);
        return;
      }
      const data = (await resp.json()) as ServerA1StatusResponse;
      if (data.configurado && data.metadata) {
        setEmMemoriaServidor(true);
        setExpiraSessaoEm(data.metadata.expiraSessaoEm);
        const atualizado: CertificadoDigitalInfo = {
          instalado: true,
          tipo: 'A1',
          nomeArquivo: data.metadata.nomeArquivo,
          titular: data.metadata.titular,
          cnpjVinculado: data.metadata.cnpjVinculado || empresa.cnpj,
          autoridadeCertificadora: data.metadata.autoridadeCertificadora,
          numeroSerie: data.metadata.numeroSerie,
          dataEmissao: data.metadata.dataEmissao,
          dataValidade: data.metadata.dataValidade,
          diasParaExpirar: data.metadata.diasParaExpirar,
          status: data.metadata.status,
          senhaSalva: false,
          wsSefazStatus: certificado.wsSefazStatus || 'NAO_TESTADO',
          ultimoTesteSefaz: certificado.ultimoTesteSefaz,
          tempoRespostaMs: certificado.tempoRespostaMs,
          tamanhoBytes: data.metadata.tamanhoBytes
        };
        setCertificado(atualizado);
        setArquivoNome(data.metadata.nomeArquivo);
        setArquivoTamanho(data.metadata.tamanhoBytes);
        if (onSalvar) onSalvar(atualizado);
      } else {
        setEmMemoriaServidor(false);
        setExpiraSessaoEm(null);
      }
    } catch {
      setEmMemoriaServidor(false);
    } finally {
      setVerificandoVault(false);
    }
  };

  useEffect(() => {
    void consultarStatusVault();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser?.uid]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErroCert(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErroCert('O arquivo .pfx/.p12 excede o limite de 2 MB.');
      return;
    }
    setArquivoSelecionado(file);
    setArquivoNome(file.name);
    setArquivoTamanho(file.size);
  };

  const handleInstalarCertificado = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroCert(null);
    setFeedbackSalvo(null);

    if (tipoCert === 'A3') {
      setErroCert(
        'Certificados A3 (Token USB / Smartcard) permanecem restritos à estação local Windows (PKCS#11) e não podem ser transmitidos ao servidor web. Para consulta automática DF-e segura, utilize o arquivo A1 (.pfx/.p12).'
      );
      return;
    }

    if (!firebaseUser) {
      setErroCert('Autentique-se com sua conta Google antes de enviar o Certificado A1 para o cofre seguro do servidor.');
      return;
    }

    if (!arquivoSelecionado) {
      setErroCert('Selecione um arquivo de certificado digital A1 (.pfx ou .p12).');
      return;
    }

    if (!senhaInput) {
      setErroCert('Informe a senha do certificado A1 para validação criptográfica no servidor.');
      return;
    }

    setEnviandoCert(true);
    try {
      const buffer = await arquivoSelecionado.arrayBuffer();
      const pfxBase64 = arrayBufferToBase64(buffer);
      const token = await firebaseUser.getIdToken();

      const resp = await fetch('/api/certificado/a1/registrar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          nomeArquivo: arquivoSelecionado.name,
          pfxBase64,
          senha: senhaInput
        })
      });

      const data = (await resp.json()) as ServerA1StatusResponse;
      if (!resp.ok || !data.sucesso || !data.metadata) {
        setErroCert(data.erro || 'Falha ao validar o certificado digital A1 no servidor.');
        return;
      }

      const certAtualizado: CertificadoDigitalInfo = {
        instalado: true,
        tipo: 'A1',
        nomeArquivo: data.metadata.nomeArquivo,
        titular: data.metadata.titular,
        cnpjVinculado: data.metadata.cnpjVinculado || empresa.cnpj,
        autoridadeCertificadora: data.metadata.autoridadeCertificadora,
        numeroSerie: data.metadata.numeroSerie,
        dataEmissao: data.metadata.dataEmissao,
        dataValidade: data.metadata.dataValidade,
        diasParaExpirar: data.metadata.diasParaExpirar,
        status: data.metadata.status,
        senhaSalva: false,
        wsSefazStatus: 'NAO_TESTADO',
        tamanhoBytes: data.metadata.tamanhoBytes
      };

      setCertificado(certAtualizado);
      if (onSalvar) onSalvar(certAtualizado);
      setEmMemoriaServidor(true);
      setExpiraSessaoEm(data.metadata.expiraSessaoEm);
      setSenhaInput('');
      setArquivoSelecionado(null);
      setFeedbackSalvo(
        'Certificado A1 validado via OpenSSL e carregado exclusivamente na memória segura do backend (nenhuma senha foi salva no navegador).'
      );
    } catch (err) {
      setErroCert(err instanceof Error ? err.message : 'Erro de comunicação com o servidor seguro.');
    } finally {
      setEnviandoCert(false);
    }
  };

  const handleRemoverVault = async () => {
    if (!firebaseUser) return;
    setErroCert(null);
    try {
      const token = await firebaseUser.getIdToken();
      await fetch('/api/certificado/a1', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      setEmMemoriaServidor(false);
      setExpiraSessaoEm(null);
      const limpo: CertificadoDigitalInfo = {
        ...certificado,
        instalado: false,
        status: 'NAO_CONFIGURADO',
        senhaSalva: false,
        wsSefazStatus: 'OFFLINE'
      };
      setCertificado(limpo);
      if (onSalvar) onSalvar(limpo);
      setFeedbackSalvo('Certificado A1 removido com segurança da memória do servidor.');
    } catch {
      setErroCert('Não foi possível remover o certificado da sessão do servidor.');
    }
  };

  const handleTestarSefaz = async () => {
    setErroCert(null);
    setResultadoTesteSefaz(null);

    if (!firebaseUser) {
      setErroCert('Faça login com sua conta Google para executar a consulta DF-e autenticada no backend.');
      return;
    }

    if (!emMemoriaServidor) {
      setErroCert(
        'Carregue o arquivo .pfx/.p12 e a senha no formulário ao lado para habilitar a consulta mTLS no servidor.'
      );
      return;
    }

    setTestandoSefaz(true);
    const inicio = performance.now();

    try {
      const token = await firebaseUser.getIdToken();
      const resp = await fetch('/api/dfe/consultar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          cnpj: empresa.cnpj,
          uf: empresa.uf,
          ambiente: ambienteSefaz,
          ultimoNsu
        })
      });

      const data = await resp.json();
      const ms = Math.round(performance.now() - inicio);

      if (!resp.ok || !data.sucesso) {
        setErroCert(data.erro || 'Falha ao consultar WebService SEFAZ DF-e.');
        return;
      }

      const docsXml: string[] = Array.isArray(data.documentosXml) ? data.documentosXml : [];
      let importados = 0;
      if (docsXml.length > 0 && onImportarXmlsDfe) {
        importados = onImportarXmlsDfe(docsXml);
      }

      setResultadoTesteSefaz({
        sucesso: Boolean(data.conectado),
        codigoStatus: String(data.cStat || 'N/D'),
        motivo: String(data.xMotivo || 'Resposta recebida.'),
        tempoRespostaMs: ms,
        ambiente: ambienteSefaz === '1' ? 'Produção Nacional (SEFAZ AN)' : 'Homologação Nacional (SEFAZ AN)',
        timestamp: new Date().toLocaleString('pt-BR'),
        qtdXmlsRetornados: importados || docsXml.length,
        ultNSU: data.ultNSU,
        maxNSU: data.maxNSU
      });

      const atualizado: CertificadoDigitalInfo = {
        ...certificado,
        wsSefazStatus: data.conectado ? 'ONLINE' : 'OFFLINE',
        ultimoTesteSefaz: new Date().toISOString(),
        tempoRespostaMs: ms
      };
      setCertificado(atualizado);
      if (onSalvar) onSalvar(atualizado);
    } catch (err) {
      setErroCert(err instanceof Error ? err.message : 'Erro ao consultar SEFAZ DF-e.');
    } finally {
      setTestandoSefaz(false);
    }
  };

  const cnpjCertLimpo = (certificado.cnpjVinculado || '').replace(/\D/g, '');
  const cnpjEmpLimpo = (empresa.cnpj || '').replace(/\D/g, '');
  const cnpjCoincide = Boolean(cnpjCertLimpo && cnpjEmpLimpo && cnpjCertLimpo === cnpjEmpLimpo);

  return (
    <div className="space-y-6">
      {/* Cabeçalho Institucional */}
      <div className="bg-slate-900 p-6 rounded-xl text-white border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
            <KeyRound className="w-4 h-4" />
            <span>Camada 1 — Entrada Oficial &amp; Cofre Backend ICP-Brasil</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Certificado Digital A1 &amp; Consulta DF-e Segura
          </h1>
          <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
            O arquivo .pfx/.p12 e sua senha são validados exclusivamente na memória volátil do servidor backend para autenticação mTLS com a Receita Federal / SEFAZ. Nenhuma chave privada ou senha é gravada no navegador ou no banco de dados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!firebaseUser && onLoginGoogle ? (
            <button
              type="button"
              onClick={onLoginGoogle}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg text-xs flex items-center gap-2 transition"
            >
              <LogIn className="w-4 h-4" />
              <span>Entrar com Google para Ativar Cofre A1</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleTestarSefaz}
              disabled={testandoSefaz || !emMemoriaServidor}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold rounded-lg text-xs flex items-center gap-2 transition"
            >
              <Radio className={`w-4 h-4 ${testandoSefaz ? 'animate-spin' : ''}`} />
              <span>{testandoSefaz ? 'Consultando DF-e SEFAZ...' : 'Consultar Distribuição DF-e'}</span>
            </button>
          )}
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('conciliacao')}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-lg text-xs border border-slate-700 transition"
            >
              Ir para Conciliação ERP
            </button>
          )}
        </div>
      </div>

      {erroCert && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{erroCert}</span>
        </div>
      )}

      {feedbackSalvo && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 font-medium flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{feedbackSalvo}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Coluna Esquerda: Metadados & Canal DF-e */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-4 gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center ${
                    emMemoriaServidor && certificado.status === 'VALIDO'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {emMemoriaServidor
                      ? 'Certificado A1 Ativo na Memória do Backend'
                      : 'Certificado A1 Não Carregado na Sessão'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {certificado.autoridadeCertificadora || 'Aguardando envio do arquivo PKCS#12 (.pfx/.p12)'}
                  </p>
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-[11px] font-medium text-slate-500 block">Validade</span>
                <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                  {emMemoriaServidor ? `${certificado.diasParaExpirar} dias` : '—'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">Titular (CN X.509)</span>
                <span className="font-semibold text-slate-900 break-words">
                  {certificado.titular || '—'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">CNPJ Extraído do Certificado</span>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {certificado.cnpjVinculado || '—'}
                  </span>
                  {cnpjCertLimpo && (
                    <span
                      className={`text-[11px] font-semibold ${
                        cnpjCoincide ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {cnpjCoincide ? 'Coincide' : 'CNPJ diferente da empresa ativa'}
                    </span>
                  )}
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">Vigência</span>
                <span className="font-mono text-slate-700 tabular-nums">
                  {certificado.dataEmissao || '—'} até {certificado.dataValidade || '—'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">Série &amp; Cofre Volátil</span>
                <span className="font-mono text-[11px] text-slate-700 break-all">
                  {emMemoriaServidor
                    ? `${certificado.numeroSerie} · Expira em ${expiraSessaoEm ? new Date(expiraSessaoEm).toLocaleTimeString('pt-BR') : '8h'}`
                    : 'Cofre vazio no servidor'}
                </span>
              </div>
            </div>

            {/* Parâmetros de Consulta DF-e */}
            <div className="p-4 rounded-xl bg-slate-900 text-white space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span className="font-semibold text-xs text-slate-200">
                    Parâmetros NFeDistribuicaoDFe (mTLS Servidor)
                  </span>
                </div>
                <span className="text-[11px] font-mono text-emerald-300">
                  {certificado.wsSefazStatus === 'ONLINE'
                    ? `ONLINE · ${certificado.tempoRespostaMs || 0} ms`
                    : emMemoriaServidor
                    ? 'PRONTO PARA CONSULTA'
                    : 'AGUARDANDO A1'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-800">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Ambiente SEFAZ</label>
                  <select
                    value={ambienteSefaz}
                    onChange={e => setAmbienteSefaz(e.target.value === '1' ? '1' : '2')}
                    className="w-full px-2.5 py-1.5 rounded bg-slate-800 border border-slate-700 text-slate-100 text-xs"
                  >
                    <option value="2">Homologação (Teste)</option>
                    <option value="1">Produção Nacional</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Último NSU</label>
                  <input
                    type="text"
                    maxLength={15}
                    value={ultimoNsu}
                    onChange={e => setUltimoNsu(e.target.value.replace(/\D/g, '').slice(0, 15))}
                    className="w-full px-2.5 py-1.5 rounded bg-slate-800 border border-slate-700 text-slate-100 font-mono text-xs tabular-nums"
                  />
                </div>

                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() => void consultarStatusVault()}
                    disabled={verificandoVault || !firebaseUser}
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${verificandoVault ? 'animate-spin' : ''}`} />
                    <span>Status</span>
                  </button>
                  {emMemoriaServidor && (
                    <button
                      type="button"
                      onClick={() => void handleRemoverVault()}
                      className="px-3 py-1.5 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-800 text-xs text-rose-200 flex items-center gap-1.5 transition"
                      title="Limpar chave privada da memória do servidor"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Limpar A1</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Coluna Direita: Envio Seguro de .PFX/.P12 */}
        <div className="lg:col-span-5 space-y-6">
          <form
            onSubmit={handleInstalarCertificado}
            className="bg-white p-6 rounded-xl border border-slate-200 space-y-4"
          >
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                <Upload className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Carregar Certificado no Cofre Seguro</h3>
                <p className="text-xs text-slate-500">Validação criptográfica OpenSSL no servidor</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <label
                className={`p-3 rounded-lg border cursor-pointer transition ${
                  tipoCert === 'A1'
                    ? 'bg-emerald-50/70 border-emerald-500 text-slate-900 font-semibold'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span>Certificado A1</span>
                  <input
                    type="radio"
                    name="tipoCert"
                    value="A1"
                    checked={tipoCert === 'A1'}
                    onChange={() => setTipoCert('A1')}
                  />
                </div>
                <span className="text-[11px] font-normal text-slate-500 block mt-0.5">
                  Arquivo .PFX / .P12
                </span>
              </label>

              <label
                className={`p-3 rounded-lg border cursor-pointer transition ${
                  tipoCert === 'A3'
                    ? 'bg-slate-100 border-slate-400 text-slate-900 font-semibold'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span>Certificado A3</span>
                  <input
                    type="radio"
                    name="tipoCert"
                    value="A3"
                    checked={tipoCert === 'A3'}
                    onChange={() => setTipoCert('A3')}
                  />
                </div>
                <span className="text-[11px] font-normal text-slate-500 block mt-0.5">
                  Token USB local
                </span>
              </label>
            </div>

            {tipoCert === 'A1' ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Arquivo PKCS#12 (.pfx ou .p12)
                </label>
                <div className="border-2 border-dashed border-slate-300 rounded-xl p-4 text-center hover:bg-slate-50 transition relative">
                  <HardDrive className="w-6 h-6 mx-auto text-slate-500 mb-1.5" />
                  <p className="text-xs font-semibold text-slate-800 truncate">
                    {arquivoNome || 'Clique para selecionar o arquivo .pfx ou .p12'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    {arquivoTamanho > 0 ? `${(arquivoTamanho / 1024).toFixed(1)} KB` : 'Máximo 2 MB · ICP-Brasil'}
                  </p>
                  <input
                    type="file"
                    accept=".pfx,.p12"
                    onChange={handleFileUpload}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </div>
              </div>
            ) : (
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs text-slate-700 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-slate-500" />
                  <span>Token USB / Smartcard (A3)</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Hardware físico não exportável exige agente local no Windows. Para sincronização automática via servidor web, utilize Certificado A1 (.pfx) ou a Importação Assistida de XML/SPED/e-CAC na aba de Conciliação.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">Senha do Certificado A1</label>
                <button
                  type="button"
                  onClick={() => setMostrarSenha(prev => !prev)}
                  className="text-[11px] text-emerald-700 hover:underline font-medium"
                >
                  {mostrarSenha ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
              <input
                type={mostrarSenha ? 'text' : 'password'}
                value={senhaInput}
                onChange={e => setSenhaInput(e.target.value)}
                placeholder="Digite a senha para validar no servidor"
                autoComplete="off"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono focus:ring-2 focus:ring-emerald-600 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500">
                A senha é usada apenas na memória do processo servidor e nunca é gravada no navegador ou no Firebase.
              </p>
            </div>

            <button
              type="submit"
              disabled={enviandoCert || !firebaseUser}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold rounded-lg text-xs transition flex items-center justify-center gap-2"
            >
              <KeyRound className="w-4 h-4 text-emerald-400" />
              <span>{enviandoCert ? 'Validando PKCS#12...' : 'Validar e Carregar no Cofre do Servidor'}</span>
            </button>
          </form>

          {resultadoTesteSefaz && (
            <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">Retorno WebService DF-e</span>
                <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                  {resultadoTesteSefaz.tempoRespostaMs} ms
                </span>
              </div>
              <p className="text-slate-700 leading-relaxed">
                Status <strong>{resultadoTesteSefaz.codigoStatus}</strong> — {resultadoTesteSefaz.motivo}
              </p>
              <div className="text-[11px] text-slate-500 pt-1.5 border-t border-slate-100 tabular-nums">
                {resultadoTesteSefaz.timestamp} · {resultadoTesteSefaz.ambiente} · {resultadoTesteSefaz.qtdXmlsRetornados} documento(s)
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
