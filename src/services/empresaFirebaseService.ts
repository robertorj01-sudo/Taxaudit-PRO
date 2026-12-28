import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { Empresa } from '../types/fiscal';

// Constantes sincronizadas exatamente com firebase-blueprint.json e firestore.rules
export const EMPRESA_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const EMPRESA_UF_PATTERN = /^[A-Z]{2}$/;

export const EMPRESA_LIMITS = {
  idMaxLength: 128,
  cnpjMinLength: 14,
  cnpjMaxLength: 18,
  razaoSocialMaxLength: 200,
  nomeFantasiaMaxLength: 200,
  inscricaoEstadualMaxLength: 40,
  inscricaoMunicipalMaxLength: 40,
  municipioMaxLength: 120,
  codigoMunicipioIBGEMaxLength: 10,
  cnaeMaxLength: 160,
  dataInicioAtividadesMaxLength: 20,
  logotipoUrlMaxLength: 400000,
  emailContatoMaxLength: 160,
  telefoneContatoMaxLength: 40,
  logradouroMaxLength: 200,
  numeroMaxLength: 30,
  complementoMaxLength: 120,
  bairroMaxLength: 120,
  cepMaxLength: 12
} as const;

export interface EmpresaFirestoreRecord extends Empresa {
  ownerId: string;
}

function clampString(value: string | undefined, maxLength: number): string {
  return (value ?? '').trim().slice(0, maxLength);
}

function clampNumber(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || Number.isNaN(value)) return undefined;
  return Math.min(100, Math.max(0, value));
}

export function gerarIdEmpresaValido(seed?: string): string {
  const sanitized = (seed || '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  if (sanitized && EMPRESA_ID_PATTERN.test(sanitized)) {
    return sanitized;
  }
  return `EMP-${Date.now()}`;
}

export function validarDadosEmpresaParaFirestore(empresa: Empresa): string | null {
  const cnpjLimpo = (empresa.cnpj || '').trim();
  if (cnpjLimpo.length < EMPRESA_LIMITS.cnpjMinLength || cnpjLimpo.length > EMPRESA_LIMITS.cnpjMaxLength) {
    return 'Informe um CNPJ válido completo (mínimo 14 caracteres) antes de salvar no Firebase.';
  }
  if (!empresa.razaoSocial || !empresa.razaoSocial.trim()) {
    return 'A Razão Social da empresa é obrigatória.';
  }
  if (!empresa.inscricaoEstadual || !empresa.inscricaoEstadual.trim()) {
    return 'A Inscrição Estadual (ou ISENTO) é obrigatória.';
  }
  if (!empresa.municipio || !empresa.municipio.trim()) {
    return 'O Município da empresa é obrigatório.';
  }
  const uf = (empresa.uf || '').trim().toUpperCase();
  if (!EMPRESA_UF_PATTERN.test(uf)) {
    return 'Selecione uma UF válida com 2 letras maiúsculas.';
  }
  if (empresa.logotipoUrl && empresa.logotipoUrl.length > EMPRESA_LIMITS.logotipoUrlMaxLength) {
    return 'O logotipo excede o limite de tamanho para armazenamento na nuvem (máx. ~300 KB após compactação).';
  }
  return null;
}

function buildMutableEmpresaPayload(empresa: Empresa, includeDeleteForEmpty: boolean) {
  const ufUpper = (empresa.uf || 'SP').trim().toUpperCase().slice(0, 2);
  const regimeValido =
    empresa.regimeTributario === 'SIMPLES_NACIONAL' ||
    empresa.regimeTributario === 'LUCRO_PRESUMIDO' ||
    empresa.regimeTributario === 'LUCRO_REAL'
      ? empresa.regimeTributario
      : 'LUCRO_REAL';
  const perfilValido =
    empresa.perfilSped === 'A' || empresa.perfilSped === 'B' || empresa.perfilSped === 'C'
      ? empresa.perfilSped
      : 'A';

  const payload: Record<string, unknown> = {
    cnpj: clampString(empresa.cnpj, EMPRESA_LIMITS.cnpjMaxLength),
    razaoSocial: clampString(empresa.razaoSocial, EMPRESA_LIMITS.razaoSocialMaxLength),
    nomeFantasia: clampString(empresa.nomeFantasia || empresa.razaoSocial, EMPRESA_LIMITS.nomeFantasiaMaxLength),
    inscricaoEstadual: clampString(empresa.inscricaoEstadual, EMPRESA_LIMITS.inscricaoEstadualMaxLength),
    uf: EMPRESA_UF_PATTERN.test(ufUpper) ? ufUpper : 'SP',
    municipio: clampString(empresa.municipio, EMPRESA_LIMITS.municipioMaxLength),
    codigoMunicipioIBGE: clampString(empresa.codigoMunicipioIBGE || '3550308', EMPRESA_LIMITS.codigoMunicipioIBGEMaxLength),
    regimeTributario: regimeValido,
    cnae: clampString(empresa.cnae, EMPRESA_LIMITS.cnaeMaxLength),
    perfilSped: perfilValido,
    dataInicioAtividades: clampString(
      empresa.dataInicioAtividades || new Date().toISOString().slice(0, 10),
      EMPRESA_LIMITS.dataInicioAtividadesMaxLength
    )
  };

  const optionalStrings: Array<[keyof Empresa, number]> = [
    ['inscricaoMunicipal', EMPRESA_LIMITS.inscricaoMunicipalMaxLength],
    ['logotipoUrl', EMPRESA_LIMITS.logotipoUrlMaxLength],
    ['emailContato', EMPRESA_LIMITS.emailContatoMaxLength],
    ['telefoneContato', EMPRESA_LIMITS.telefoneContatoMaxLength],
    ['logradouro', EMPRESA_LIMITS.logradouroMaxLength],
    ['numero', EMPRESA_LIMITS.numeroMaxLength],
    ['complemento', EMPRESA_LIMITS.complementoMaxLength],
    ['bairro', EMPRESA_LIMITS.bairroMaxLength],
    ['cep', EMPRESA_LIMITS.cepMaxLength]
  ];

  for (const [key, maxLen] of optionalStrings) {
    const rawVal = empresa[key];
    if (typeof rawVal === 'string' && rawVal.trim().length > 0) {
      payload[key] = rawVal.trim().slice(0, maxLen);
    } else if (includeDeleteForEmpty) {
      payload[key] = deleteField();
    }
  }

  const aliquota = clampNumber(empresa.aliquotaIcmsPadrao);
  if (aliquota !== undefined) {
    payload.aliquotaIcmsPadrao = aliquota;
  } else if (includeDeleteForEmpty) {
    payload.aliquotaIcmsPadrao = deleteField();
  }

  const credito = clampNumber(empresa.aproveitamentoCreditoInsumos);
  if (credito !== undefined) {
    payload.aproveitamentoCreditoInsumos = credito;
  } else if (includeDeleteForEmpty) {
    payload.aproveitamentoCreditoInsumos = deleteField();
  }

  const ibsPadrao = clampNumber(empresa.aliquotaIbsPadrao);
  if (ibsPadrao !== undefined) {
    payload.aliquotaIbsPadrao = ibsPadrao;
  } else if (includeDeleteForEmpty) {
    payload.aliquotaIbsPadrao = deleteField();
  }

  const cbsPadrao = clampNumber(empresa.aliquotaCbsPadrao);
  if (cbsPadrao !== undefined) {
    payload.aliquotaCbsPadrao = cbsPadrao;
  } else if (includeDeleteForEmpty) {
    payload.aliquotaCbsPadrao = deleteField();
  }

  if (
    typeof empresa.anoTransicaoReforma === 'number' &&
    empresa.anoTransicaoReforma >= 2026 &&
    empresa.anoTransicaoReforma <= 2033
  ) {
    payload.anoTransicaoReforma = Math.round(empresa.anoTransicaoReforma);
  } else if (includeDeleteForEmpty) {
    payload.anoTransicaoReforma = deleteField();
  }

  if (empresa.plano === 'TAXAUDIT_PRO' || empresa.plano === 'TRIAL') {
    payload.plano = empresa.plano;
  } else if (includeDeleteForEmpty) {
    payload.plano = deleteField();
  }

  if (
    empresa.ciclo === 'mensal' ||
    empresa.ciclo === 'semestral' ||
    empresa.ciclo === 'anual' ||
    empresa.ciclo === 'bienal'
  ) {
    payload.ciclo = empresa.ciclo;
  } else if (includeDeleteForEmpty) {
    payload.ciclo = deleteField();
  }

  if (
    empresa.status === 'trial' ||
    empresa.status === 'ativo' ||
    empresa.status === 'vencido' ||
    empresa.status === 'cancelado'
  ) {
    payload.status = empresa.status;
  } else if (includeDeleteForEmpty) {
    payload.status = deleteField();
  }

  if (
    typeof empresa.dataInicioAssinatura === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(empresa.dataInicioAssinatura)
  ) {
    payload.dataInicioAssinatura = empresa.dataInicioAssinatura;
  } else if (includeDeleteForEmpty) {
    payload.dataInicioAssinatura = deleteField();
  }

  if (
    typeof empresa.dataExpiracao === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(empresa.dataExpiracao)
  ) {
    payload.dataExpiracao = empresa.dataExpiracao;
  } else if (includeDeleteForEmpty) {
    payload.dataExpiracao = deleteField();
  }

  if (typeof empresa.renovacaoAutomatica === 'boolean') {
    payload.renovacaoAutomatica = empresa.renovacaoAutomatica;
  } else if (includeDeleteForEmpty) {
    payload.renovacaoAutomatica = deleteField();
  }

  if (
    empresa.gatewayPagamento === 'asaas' ||
    empresa.gatewayPagamento === 'mercadopago' ||
    empresa.gatewayPagamento === 'stripe' ||
    empresa.gatewayPagamento === 'sandbox'
  ) {
    payload.gatewayPagamento = empresa.gatewayPagamento;
  } else if (includeDeleteForEmpty) {
    payload.gatewayPagamento = deleteField();
  }

  if (typeof empresa.ultimoPagamentoId === 'string' && empresa.ultimoPagamentoId.trim().length > 0) {
    payload.ultimoPagamentoId = empresa.ultimoPagamentoId.trim().slice(0, 128);
  } else if (includeDeleteForEmpty) {
    payload.ultimoPagamentoId = deleteField();
  }

  if (
    typeof empresa.valorCiclo === 'number' &&
    Number.isFinite(empresa.valorCiclo) &&
    empresa.valorCiclo >= 0 &&
    empresa.valorCiclo <= 100000
  ) {
    payload.valorCiclo = Math.round(empresa.valorCiclo * 100) / 100;
  } else if (includeDeleteForEmpty) {
    payload.valorCiclo = deleteField();
  }

  if (typeof empresa.trialUsado === 'boolean') {
    payload.trialUsado = empresa.trialUsado;
  } else if (includeDeleteForEmpty) {
    payload.trialUsado = deleteField();
  }

  return payload;
}

export async function compactarLogotipoParaFirestore(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo de imagem.'));
    reader.readAsDataURL(file);
  });

  if (dataUrl.length <= 280000 || file.type === 'image/svg+xml') {
    if (dataUrl.length > EMPRESA_LIMITS.logotipoUrlMaxLength) {
      throw new Error('A imagem SVG excede o tamanho máximo suportado pelo Firebase.');
    }
    return dataUrl;
  }

  // Redimensiona e comprime imagens grandes para caber com folga no documento do Firestore (< 1 MB)
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 480;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Não foi possível processar a imagem do logotipo.'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      const compressedWebp = canvas.toDataURL('image/webp', 0.82);
      if (compressedWebp.length <= 320000) {
        resolve(compressedWebp);
        return;
      }
      const compressedJpeg = canvas.toDataURL('image/jpeg', 0.75);
      if (compressedJpeg.length <= EMPRESA_LIMITS.logotipoUrlMaxLength) {
        resolve(compressedJpeg);
        return;
      }
      reject(new Error('Imagem muito grande mesmo após compactação. Escolha um arquivo menor.'));
    };
    img.onerror = () => reject(new Error('Arquivo de imagem inválido ou corrompido.'));
    img.src = dataUrl;
  });
}

export async function listarEmpresasFirestore(uid: string): Promise<EmpresaFirestoreRecord[]> {
  if (!uid) return [];
  const collectionPath = 'empresas';
  try {
    const q = query(
      collection(db, collectionPath),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(docSnap => {
      const data = docSnap.data();
      return {
        id: String(data.id || docSnap.id),
        ownerId: String(data.ownerId || uid),
        cnpj: String(data.cnpj || ''),
        razaoSocial: String(data.razaoSocial || ''),
        nomeFantasia: String(data.nomeFantasia || ''),
        inscricaoEstadual: String(data.inscricaoEstadual || ''),
        inscricaoMunicipal: typeof data.inscricaoMunicipal === 'string' ? data.inscricaoMunicipal : undefined,
        uf: String(data.uf || 'SP'),
        municipio: String(data.municipio || ''),
        codigoMunicipioIBGE: String(data.codigoMunicipioIBGE || ''),
        regimeTributario: data.regimeTributario,
        cnae: String(data.cnae || ''),
        perfilSped: data.perfilSped,
        dataInicioAtividades: String(data.dataInicioAtividades || ''),
        logotipoUrl: typeof data.logotipoUrl === 'string' ? data.logotipoUrl : undefined,
        emailContato: typeof data.emailContato === 'string' ? data.emailContato : undefined,
        telefoneContato: typeof data.telefoneContato === 'string' ? data.telefoneContato : undefined,
        logradouro: typeof data.logradouro === 'string' ? data.logradouro : undefined,
        numero: typeof data.numero === 'string' ? data.numero : undefined,
        complemento: typeof data.complemento === 'string' ? data.complemento : undefined,
        bairro: typeof data.bairro === 'string' ? data.bairro : undefined,
        cep: typeof data.cep === 'string' ? data.cep : undefined,
        aliquotaIcmsPadrao: typeof data.aliquotaIcmsPadrao === 'number' ? data.aliquotaIcmsPadrao : undefined,
        aproveitamentoCreditoInsumos:
          typeof data.aproveitamentoCreditoInsumos === 'number' ? data.aproveitamentoCreditoInsumos : undefined,
        aliquotaIbsPadrao: typeof data.aliquotaIbsPadrao === 'number' ? data.aliquotaIbsPadrao : undefined,
        aliquotaCbsPadrao: typeof data.aliquotaCbsPadrao === 'number' ? data.aliquotaCbsPadrao : undefined,
        anoTransicaoReforma: typeof data.anoTransicaoReforma === 'number' ? data.anoTransicaoReforma : undefined,
        plano: data.plano === 'TAXAUDIT_PRO' || data.plano === 'TRIAL' ? data.plano : undefined,
        ciclo: data.ciclo,
        status: data.status,
        dataInicioAssinatura: typeof data.dataInicioAssinatura === 'string' ? data.dataInicioAssinatura : undefined,
        dataExpiracao: typeof data.dataExpiracao === 'string' ? data.dataExpiracao : undefined,
        renovacaoAutomatica: typeof data.renovacaoAutomatica === 'boolean' ? data.renovacaoAutomatica : undefined,
        gatewayPagamento: data.gatewayPagamento,
        ultimoPagamentoId: typeof data.ultimoPagamentoId === 'string' ? data.ultimoPagamentoId : undefined,
        valorCiclo: typeof data.valorCiclo === 'number' ? data.valorCiclo : undefined,
        trialUsado: typeof data.trialUsado === 'boolean' ? data.trialUsado : undefined
      } as EmpresaFirestoreRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }
}

export async function salvarEmpresaFirestore(
  empresa: Empresa,
  isExistingDoc: boolean
): Promise<EmpresaFirestoreRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Faça login com sua conta Google para salvar empresas no Firebase.');
  }

  const validationError = validarDadosEmpresaParaFirestore(empresa);
  if (validationError) {
    throw new Error(validationError);
  }

  const docId = gerarIdEmpresaValido(empresa.id);
  const docPath = `empresas/${docId}`;

  try {
    if (isExistingDoc) {
      const updatePayload = buildMutableEmpresaPayload(empresa, true);
      await updateDoc(doc(db, 'empresas', docId), {
        ...updatePayload,
        updatedAt: serverTimestamp()
      });
    } else {
      const createPayload = buildMutableEmpresaPayload(empresa, false);
      await setDoc(doc(db, 'empresas', docId), {
        id: docId,
        ownerId: uid,
        ...createPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    const cleanFields = buildMutableEmpresaPayload(empresa, false);
    return {
      ...cleanFields,
      id: docId,
      ownerId: uid
    } as EmpresaFirestoreRecord;
  } catch (error) {
    handleFirestoreError(
      error,
      isExistingDoc ? OperationType.UPDATE : OperationType.CREATE,
      docPath
    );
  }
}

export async function excluirEmpresaFirestore(empresaId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Faça login com sua conta Google para excluir empresas no Firebase.');
  }
  if (!EMPRESA_ID_PATTERN.test(empresaId)) {
    throw new Error('Identificador de empresa inválido.');
  }
  const docPath = `empresas/${empresaId}`;
  try {
    await deleteDoc(doc(db, 'empresas', empresaId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function atualizarAssinaturaEmpresaFirestore(
  empresa: Empresa,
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
    | 'trialUsado'
  >
): Promise<EmpresaFirestoreRecord> {
  const atualizada: Empresa = {
    ...empresa,
    ...dadosAssinatura
  };
  const docId = gerarIdEmpresaValido(atualizada.id);
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Autentique-se com sua conta Google para sincronizar a assinatura no Firebase.');
  }
  const existente = await listarEmpresasFirestore(uid);
  const jaExiste = existente.some(item => item.id === docId);
  return salvarEmpresaFirestore({ ...atualizada, id: docId }, jaExiste);
}
