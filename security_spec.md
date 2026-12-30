# Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Strict Ownership**: Every document in `/empresas/{empresaId}`, `/lotes_conciliacao/{loteId}`, and `/lotes_conciliacao/{loteId}/itens/{itemId}` must have `ownerId == request.auth.uid` on creation, and `ownerId` is immutable after creation.
2. **Master Gate & Relational Integrity**:
   - Creating a `/lotes_conciliacao/{loteId}` requires the referenced `/empresas/{empresaId}` to exist and belong to `request.auth.uid`.
   - Every operation on `/lotes_conciliacao/{loteId}/itens/{itemId}` verifies via `get()` (or `getAfter()` on atomic batch create) that the parent `/lotes_conciliacao/{loteId}` belongs to `request.auth.uid`.
3. **Verified Email Mandate**: Only authenticated users with `request.auth.token.email_verified == true` may read, list, create, update, or delete records.
4. **Certificate Boundary**: `.pfx` / `.p12` binary files and passphrases are NEVER stored in Firestore or browser storage; they remain strictly in backend server memory (`server.ts`).
5. **Temporal & Schema Integrity**: `createdAt == request.time` (immutable) and `updatedAt == request.time`; bounded arrays (`divergencias.size() <= 15`) and strict `hasOnly()` key enforcement on create and update.
6. **Subscription & Trial Integrity**: Optional subscription attributes on `/empresas/{empresaId}` (`plano`, `ciclo`, `status`, `dataInicioAssinatura`, `dataExpiracao`, `renovacaoAutomatica`, `gatewayPagamento`, `ultimoPagamentoId`, `valorCiclo`, `trialUsado`) are strictly constrained to allowlisted enums (`plano` in `TAXAUDIT_PRO | TRIAL`, `status` in `trial | ativo | vencido | cancelado`), `YYYY-MM-DD` date formats, and bounded numbers. Once `trialUsado` is `true`, updates cannot reset it to `false`.
7. **LGPD Marketing Consent Boundary**: Optional commercial opt-in fields on `/empresas/{empresaId}` (`consentimentoMarketing`, `consentimentoMarketingEm`, `consentimentoMarketingVersao`) are strictly typed (`bool`, `string <= 40`, `string <= 20`). No XMLs, NF-e items, or operational database records may ever be written to `/empresas/{empresaId}`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Create**: Create `/empresas/emp_001` or `/lotes_conciliacao/lote_001` with `request.auth == null`.
2. **Unverified Email**: Create `/lotes_conciliacao/lote_001` with `email_verified: false`.
3. **Owner Spoofing**: Create `/lotes_conciliacao/lote_001` where `ownerId != request.auth.uid`.
4. **Ghost / Shadow Field**: Create `/lotes_conciliacao/lote_001` with extra key `pfxPassword: "123"`.
5. **Orphaned Lote**: Create `/lotes_conciliacao/lote_001` referencing an `empresaId` owned by another user or non-existent.
6. **ID Poisoning**: Create `/lotes_conciliacao/lote$bad..id` violating `^[a-zA-Z0-9_\-]+$`.
7. **Forged Timestamp**: Create `/lotes_conciliacao/lote_001` with client-supplied `createdAt` not equal to `request.time`.
8. **Oversized Array / DoW Attack**: Create `/lotes_conciliacao/lote_001/itens/item_01` with 20 elements in `divergencias` (`> 15`).
9. **Invalid Enum / Competence**: Create `/lotes_conciliacao/lote_001` with `competencia: "2026"` or `statusConciliacao: "UNKNOWN"`.
10. **Immutable Field Tampering**: Update `ownerId`, `empresaId`, `cnpj`, `competencia`, or `createdAt` on an existing `/lotes_conciliacao/lote_001`.
11. **Cross-Tenant List Query**: User B (`uid_b`) attempts `list` on `/lotes_conciliacao` or `/lotes_conciliacao/lote_a/itens` owned by User A.
12. **Cross-Tenant Delete**: User B (`uid_b`) attempts to `delete` `/lotes_conciliacao/lote_a/itens/item_1` owned by User A.
13. **Subscription Poisoning**: User A attempts to set invalid `ciclo`, `status`, or malformed `dataExpiracao` on `/empresas/emp_001`.
14. **Trial Reset Tampering**: User A attempts to update `trialUsado` from `true` back to `false` on `/empresas/emp_001`.
15. **LGPD Consent Type / XML Leak Injection**: User A attempts to pass non-boolean `consentimentoMarketing` or extra field `rawXml` / `documentos` on `/empresas/emp_001`.
