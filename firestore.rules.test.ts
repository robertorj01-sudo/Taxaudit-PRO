/**
 * Security Rules Specification Verification (Phase 0 TDD)
 * Validates the "Dirty Dozen" adversarial payloads against the Firestore rules invariants.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Create on LoteConciliacao',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_01',
    auth: null,
    payload: { id: 'LOTE_TEST_01', ownerId: 'user_a', competencia: '2026-12' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 2,
    name: 'Unverified Email Create',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_02',
    auth: { uid: 'user_a', email_verified: false },
    payload: { id: 'LOTE_TEST_02', ownerId: 'user_a', competencia: '2026-12' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 3,
    name: 'Identity Spoofing (ownerId mismatch)',
    operation: 'create',
    path: '/empresas/EMP_TEST_03',
    auth: { uid: 'user_a', email_verified: true },
    payload: { id: 'EMP_TEST_03', ownerId: 'user_victim', razaoSocial: 'EMPRESA SPOOF' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 4,
    name: 'Shadow / Ghost Field Injection (pfxPassword)',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_04',
    auth: { uid: 'user_a', email_verified: true },
    payload: { id: 'LOTE_TEST_04', ownerId: 'user_a', pfxPassword: 'secret' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 5,
    name: 'Orphaned Lote Referencing Foreign Empresa',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_05',
    auth: { uid: 'user_a', email_verified: true },
    payload: { id: 'LOTE_TEST_05', ownerId: 'user_a', empresaId: 'EMP_OWNED_BY_USER_B' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 6,
    name: 'Path Variable ID Poisoning',
    operation: 'create',
    path: '/lotes_conciliacao/invalid.id$with*chars',
    auth: { uid: 'user_a', email_verified: true },
    payload: { id: 'invalid.id$with*chars', ownerId: 'user_a' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 7,
    name: 'Client-Forged Timestamp',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_07',
    auth: { uid: 'user_a', email_verified: true },
    payload: { id: 'LOTE_TEST_07', ownerId: 'user_a', createdAt: '1999-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 8,
    name: 'Oversized Divergencias Array (>15 entries)',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_08/itens/ITEM_01',
    auth: { uid: 'user_a', email_verified: true },
    payload: { id: 'ITEM_01', loteId: 'LOTE_TEST_08', ownerId: 'user_a', divergencias: Array(20).fill('x') },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 9,
    name: 'Value Poisoning (Invalid Competence & Status)',
    operation: 'create',
    path: '/lotes_conciliacao/LOTE_TEST_09/itens/ITEM_09',
    auth: { uid: 'user_a', email_verified: true },
    payload: { statusConciliacao: 'UNKNOWN_STATUS' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 10,
    name: 'Immutable Field Tampering on Update',
    operation: 'update',
    path: '/lotes_conciliacao/LOTE_TEST_10',
    auth: { uid: 'user_a', email_verified: true },
    payload: { ownerId: 'user_b', competencia: '2025-01', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 11,
    name: 'Cross-Tenant List Query Without Owner Filter',
    operation: 'list',
    path: '/lotes_conciliacao/LOTE_OWNED_BY_A/itens',
    auth: { uid: 'user_b', email_verified: true },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 12,
    name: 'Cross-Tenant Delete Attempt',
    operation: 'delete',
    path: '/lotes_conciliacao/LOTE_OWNED_BY_A/itens/ITEM_01',
    auth: { uid: 'user_b', email_verified: true },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 13,
    name: 'Subscription Enum & Expiration Format Poisoning on Empresa',
    operation: 'update',
    path: '/empresas/EMP_TEST_03',
    auth: { uid: 'user_a', email_verified: true },
    payload: { ciclo: 'vitalicio_gratuito', status: 'ilimitado', dataExpiracao: '9999' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 14,
    name: 'Trial Reset Tampering (trialUsado true -> false)',
    operation: 'update',
    path: '/empresas/EMP_TEST_03',
    auth: { uid: 'user_a', email_verified: true },
    payload: { trialUsado: false, status: 'trial' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 15,
    name: 'LGPD Consent Type Poisoning & XML Leak on Empresa',
    operation: 'update',
    path: '/empresas/EMP_TEST_03',
    auth: { uid: 'user_a', email_verified: true },
    payload: { consentimentoMarketing: 'yes', rawXml: '<nfeProc/>' },
    expected: 'PERMISSION_DENIED'
  }
];
