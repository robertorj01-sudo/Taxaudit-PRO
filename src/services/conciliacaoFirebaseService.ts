import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  Empresa,
  ItemConciliacaoFiscal,
  LoteConciliacaoFiscal
} from '../types/fiscal';
import {
  gerarIdEmpresaValido,
  salvarEmpresaFirestore
} from './empresaFirebaseService';

function clampString(v: string | undefined, max: number): string {
  return (v ?? '').trim().slice(0, max);
}

function safeNum(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export async function salvarLoteConciliacaoFirestore(
  empresa: Empresa,
  lote: LoteConciliacaoFiscal,
  itens: ItemConciliacaoFiscal[]
): Promise<LoteConciliacaoFiscal> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Faça login com sua conta Google para salvar a conciliação no Firebase.');
  }

  const empresaId = gerarIdEmpresaValido(empresa.id);
  // Garante existência da empresa no Firestore para respeitar integridade referencial das rules
  const empRef = doc(db, 'empresas', empresaId);
  let empExists = false;
  try {
    const empSnap = await getDoc(empRef);
    if (empSnap.exists()) {
      const empOwner = empSnap.data()?.ownerId;
      if (empOwner && empOwner !== uid) {
        throw new Error('Bloqueado: a empresa selecionada pertence a outra conta Google.');
      }
      empExists = true;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions') || msg.includes('Bloqueado:')) {
      throw err;
    }
    empExists = false;
  }
  if (!empExists) {
    await salvarEmpresaFirestore({ ...empresa, id: empresaId }, false);
  }

  const loteId = gerarIdEmpresaValido(lote.id);
  const lotePath = `lotes_conciliacao/${loteId}`;

  try {
    const batch = writeBatch(db);
    const loteRef = doc(db, 'lotes_conciliacao', loteId);

    batch.set(loteRef, {
      id: loteId,
      ownerId: uid,
      empresaId,
      cnpj: clampString(lote.cnpj, 18),
      competencia: clampString(lote.competencia, 7),
      regimeTributario: lote.regimeTributario,
      anoReforma: Math.min(2033, Math.max(2026, Math.round(lote.anoReforma || 2026))),
      fonteOficial: clampString(lote.fonteOficial || 'Importação Assistida', 120),
      totalInterno: safeNum(lote.totalInterno),
      totalOficial: safeNum(lote.totalOficial),
      diferencaValor: safeNum(lote.diferencaValor),
      totalIcmsInterno: safeNum(lote.totalIcmsInterno),
      totalIcmsOficial: safeNum(lote.totalIcmsOficial),
      totalIbsInterno: safeNum(lote.totalIbsInterno),
      totalIbsOficial: safeNum(lote.totalIbsOficial),
      totalCbsInterno: safeNum(lote.totalCbsInterno),
      totalCbsOficial: safeNum(lote.totalCbsOficial),
      qtdConciliados: Math.max(0, Math.round(lote.qtdConciliados)),
      qtdDivergentes: Math.max(0, Math.round(lote.qtdDivergentes)),
      qtdSoInterna: Math.max(0, Math.round(lote.qtdSoInterna)),
      qtdSoOficial: Math.max(0, Math.round(lote.qtdSoOficial)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    // Limite seguro por batch (<= 200 itens)
    const itensLimitados = itens.slice(0, 200);
    for (const item of itensLimitados) {
      const itemId = gerarIdEmpresaValido(item.id);
      const itemRef = doc(db, 'lotes_conciliacao', loteId, 'itens', itemId);
      const divs = (item.divergencias || [])
        .slice(0, 15)
        .map(d => clampString(d, 300))
        .filter(Boolean);

      batch.set(itemRef, {
        id: itemId,
        loteId,
        ownerId: uid,
        chaveAcesso: clampString(item.chaveAcesso, 60),
        numero: clampString(item.numero, 30),
        serie: clampString(item.serie, 20),
        tipoDocumento: clampString(item.tipoDocumento, 20),
        dataEmissao: clampString(item.dataEmissao, 30),
        emitenteCnpj: clampString(item.emitenteCnpj, 20),
        emitenteRazao: clampString(item.emitenteRazao, 200),
        destinatarioCnpj: clampString(item.destinatarioCnpj, 20),
        cfopInterno: clampString(item.cfopInterno, 10),
        cfopOficial: clampString(item.cfopOficial, 10),
        cstInterno: clampString(item.cstInterno, 10),
        cstOficial: clampString(item.cstOficial, 10),
        statusConciliacao: item.statusConciliacao,
        valorTotalInterno: safeNum(item.valorTotalInterno),
        valorTotalOficial: safeNum(item.valorTotalOficial),
        diferencaTotal: safeNum(item.diferencaTotal),
        baseCalculoInterna: safeNum(item.baseCalculoInterna),
        baseCalculoOficial: safeNum(item.baseCalculoOficial),
        icmsInterno: safeNum(item.icmsInterno),
        icmsOficial: safeNum(item.icmsOficial),
        ipiInterno: safeNum(item.ipiInterno),
        ipiOficial: safeNum(item.ipiOficial),
        pisInterno: safeNum(item.pisInterno),
        pisOficial: safeNum(item.pisOficial),
        cofinsInterno: safeNum(item.cofinsInterno),
        cofinsOficial: safeNum(item.cofinsOficial),
        ibsInterno: safeNum(item.ibsInterno),
        ibsOficial: safeNum(item.ibsOficial),
        cbsInterno: safeNum(item.cbsInterno),
        cbsOficial: safeNum(item.cbsOficial),
        divergencias: divs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    await batch.commit();
    return {
      ...lote,
      id: loteId,
      ownerId: uid,
      empresaId
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, lotePath);
  }
}

export async function listarLotesConciliacaoFirestore(
  uid: string
): Promise<LoteConciliacaoFiscal[]> {
  if (!uid) return [];
  const path = 'lotes_conciliacao';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map(d => {
        const data = d.data();
        const createdAt =
          data.createdAt && typeof data.createdAt.toDate === 'function'
            ? data.createdAt.toDate().toISOString()
            : new Date().toISOString();
        return {
          id: String(data.id || d.id),
          ownerId: String(data.ownerId || uid),
          empresaId: String(data.empresaId || ''),
          cnpj: String(data.cnpj || ''),
          competencia: String(data.competencia || ''),
          regimeTributario: data.regimeTributario,
          anoReforma: Number(data.anoReforma || 2026),
          fonteOficial: String(data.fonteOficial || ''),
          totalInterno: Number(data.totalInterno || 0),
          totalOficial: Number(data.totalOficial || 0),
          diferencaValor: Number(data.diferencaValor || 0),
          totalIcmsInterno: Number(data.totalIcmsInterno || 0),
          totalIcmsOficial: Number(data.totalIcmsOficial || 0),
          totalIbsInterno: Number(data.totalIbsInterno || 0),
          totalIbsOficial: Number(data.totalIbsOficial || 0),
          totalCbsInterno: Number(data.totalCbsInterno || 0),
          totalCbsOficial: Number(data.totalCbsOficial || 0),
          qtdConciliados: Number(data.qtdConciliados || 0),
          qtdDivergentes: Number(data.qtdDivergentes || 0),
          qtdSoInterna: Number(data.qtdSoInterna || 0),
          qtdSoOficial: Number(data.qtdSoOficial || 0),
          dataCriacao: createdAt
        } as LoteConciliacaoFiscal;
      })
      .sort((a, b) => (b.dataCriacao || '').localeCompare(a.dataCriacao || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function carregarItensLoteFirestore(
  loteId: string
): Promise<ItemConciliacaoFiscal[]> {
  const uid = auth.currentUser?.uid;
  if (!uid || !loteId) return [];
  const path = `lotes_conciliacao/${loteId}/itens`;
  try {
    const q = query(
      collection(db, 'lotes_conciliacao', loteId, 'itens'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        chaveAcesso: String(data.chaveAcesso || ''),
        numero: String(data.numero || ''),
        serie: String(data.serie || ''),
        tipoDocumento: String(data.tipoDocumento || ''),
        dataEmissao: String(data.dataEmissao || ''),
        emitenteCnpj: String(data.emitenteCnpj || ''),
        emitenteRazao: String(data.emitenteRazao || ''),
        destinatarioCnpj: String(data.destinatarioCnpj || ''),
        cfopInterno: String(data.cfopInterno || ''),
        cfopOficial: String(data.cfopOficial || ''),
        cstInterno: String(data.cstInterno || ''),
        cstOficial: String(data.cstOficial || ''),
        statusConciliacao: data.statusConciliacao,
        valorTotalInterno: Number(data.valorTotalInterno || 0),
        valorTotalOficial: Number(data.valorTotalOficial || 0),
        diferencaTotal: Number(data.diferencaTotal || 0),
        baseCalculoInterna: Number(data.baseCalculoInterna || 0),
        baseCalculoOficial: Number(data.baseCalculoOficial || 0),
        icmsInterno: Number(data.icmsInterno || 0),
        icmsOficial: Number(data.icmsOficial || 0),
        ipiInterno: Number(data.ipiInterno || 0),
        ipiOficial: Number(data.ipiOficial || 0),
        pisInterno: Number(data.pisInterno || 0),
        pisOficial: Number(data.pisOficial || 0),
        cofinsInterno: Number(data.cofinsInterno || 0),
        cofinsOficial: Number(data.cofinsOficial || 0),
        ibsInterno: Number(data.ibsInterno || 0),
        ibsOficial: Number(data.ibsOficial || 0),
        cbsInterno: Number(data.cbsInterno || 0),
        cbsOficial: Number(data.cbsOficial || 0),
        divergencias: Array.isArray(data.divergencias) ? data.divergencias.map(String) : []
      } as ItemConciliacaoFiscal;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function excluirLoteConciliacaoFirestore(loteId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !loteId) return;
  const path = `lotes_conciliacao/${loteId}`;
  try {
    await deleteDoc(doc(db, 'lotes_conciliacao', loteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
