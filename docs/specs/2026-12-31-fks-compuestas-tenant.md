---

title: "FKs Compuestas Multi-Tenant (organization_id, id) en 9 Tablas"
status: done
gates: 2
tier: 2
updated: 2026-12-31
---

# Spec — FKs Compuestas Multi-Tenant (`organization_id`, `id`)

## 1. Objetivo

Blindar la integridad referencial multi-tenant directamente en PostgreSQL 18 reemplazando las **20 claves foráneas inter-tabla simples** de las **9 tablas tenant** por **claves foráneas compuestas `(organization_id, <fk>) → parent(organization_id, id)`**. Así, ninguna relación entre comprobantes, pagos, asignaciones, recibos, sesiones/ajustes de caja, cuentas, contrapartes o movimientos del ledger puede cruzar de organización, incluso si un proceso o mantenimiento corre con un rol que omite RLS (`BYPASSRLS`).

## 2. Alcance (9 tablas padre / 20 FKs inter-tabla)

### Tablas padre con `UNIQUE (organization_id, id)`

- `accounts` (`accounts_org_id_unique`)
- `counterparties` (`counterparties_org_id_unique`)
- `sales` (`sales_org_id_unique`)
- `purchases` (`purchases_org_id_unique`)
- `payments` (`payments_org_id_unique`)
- `payment_obligations` (`payment_obligations_org_id_unique`)
- `payment_receipts` (`payment_receipts_org_id_unique`)
- `cash_sessions` (`cash_sessions_org_id_unique`)
- `cash_adjustments` (`cash_adjustments_org_id_unique`)

### Relaciones compuestas `(organization_id, <fk>) → parent(organization_id, id)` (`MATCH SIMPLE`)

- `sales` → `counterparties`: `sales_org_counterparty_fk` (1)
- `purchases` → `counterparties`: `purchases_org_supplier_fk` (1)
- `cash_sessions` → `accounts`: `cash_sessions_org_account_fk` (1)
- `cash_adjustments` → `cash_sessions`: `cash_adjustments_org_session_fk` (1)
- `payment_obligations` → `sales`, `purchases`: `payment_obligations_org_sale_fk`, `payment_obligations_org_purchase_fk` (2)
- `payment_receipts` → `sales`, `purchases`, `counterparties`: `payment_receipts_org_sale_fk`, `payment_receipts_org_purchase_fk`, `payment_receipts_org_counterparty_fk` (3)
- `payments` → `sales`, `purchases`, `counterparties`, `payment_receipts`, `accounts`: `payments_org_sale_fk`, `payments_org_purchase_fk`, `payments_org_counterparty_fk`, `payments_org_receipt_fk`, `payments_org_account_fk` (5)
- `payment_allocations` → `payments`, `payment_obligations`: `payment_allocations_org_payment_fk`, `payment_allocations_org_obligation_fk` (2)
- `ledger_entries` → `accounts`, `payments`, `cash_sessions`, `cash_adjustments`: `ledger_entries_org_account_fk`, `ledger_entries_org_source_payment_fk`, `ledger_entries_org_source_cash_session_fk`, `ledger_entries_org_source_adjustment_fk` (4)

## 3. Las 4 preguntas verificables

1. **¿Qué puede hacer el operador / sistema?** Seguir ejecutando todos los flujos comerciales, de cobros/pagos, caja y reportes sin cambios visibles, con la garantía estructural en PostgreSQL de que ninguna relación entre tablas tenant puede apuntar a otra organización.
2. **¿Qué resultado verificable obtiene?** Las 9 tablas padre garantizan unicidad `(organization_id, id)`, las 20 FKs simples se sustituyen por FKs compuestas `(organization_id, <fk>)` con `MATCH SIMPLE`, y PostgreSQL rechaza con error de integridad referencial (`23503`) cualquier intento cross-tenant incluso desde una conexión administradora sin RLS.
3. **¿Qué invariantes, permisos o compatibilidad debe respetar?**
   - Cero cambios en contratos HTTP/OpenAPI, `@gestion-comercial/api-client`, lógica de negocio o UI Web.
   - Columnas opcionales en `NULL` (boletas anuladas sin cliente, pagos por lote sin documento único, movimientos manuales en ledger) siguen siendo válidas (`MATCH SIMPLE`).
   - Se preservan intactas las FKs raíz `organization_id → organizations(id)`, RLS (`NOBYPASSRLS`), triggers append-only y acciones referenciales `NO ACTION`.
4. **¿Cómo se prueba cada criterio?**
   - Migración versionada `0022_composite_tenant_fks.sql` aplicada sobre BD limpia y con seed local en PostgreSQL 18 (Testcontainers).
   - Tests de integración PG18 en `rls-and-auth.integration.test.ts` que verifican `pg_constraint`, el rechazo `23503` al enlazar entidades de Org A con Org B vía `adminUrl` (`BYPASSRLS`) y los casos válidos con FKs opcionales nulas (`MATCH SIMPLE`).
   - Verificación completa: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm check:openapi`, `pnpm test:integration` (16/16 PG18) y `pnpm build`.

## 4. `decision-challenge` (Tier 2 — Migración estructural BD)

| Supuesto crítico                                                     | Evidencia / Riesgo                                                                         | Mitigación                                                                                                                                                                 |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No existen registros cross-tenant inconsistentes en bases activas    | Si hubiera una fila cruzada, `ADD CONSTRAINT` abortaría la migración                       | La migración corre transaccionalmente y primero añade `UNIQUE` + FKs compuestas antes de eliminar las simples; en producción exige respaldo `pg_dump` previo según runbook |
| FKs compuestas sobre columnas opcionales (`NULL`)                    | Un modo `MATCH FULL` rompería boletas anuladas sin cliente, pagos por lote y ledger manual | Usar explícitamente `MATCH SIMPLE` de PostgreSQL y validarlo con las 16 suites PG18 y un caso explícito                                                                    |
| 9 restricciones `UNIQUE (organization_id, id)` + reemplazo de 20 FKs | Agrega 9 índices B-tree y requiere bloqueo breve de tabla al migrar                        | Volumen MYPE acotado (bloqueo de milisegundos); además los índices `(organization_id, id)` benefician queries filtradas por tenant                                         |

- **Veredicto:** **`proceed`**.

## 5. Criterios de aceptación

- [x] **CA-1:** Las 9 tablas padre definen `UNIQUE (organization_id, id)` tanto en el esquema Drizzle como en la migración SQL `0022`.
- [x] **CA-2:** Las 20 FKs inter-tabla simples se reemplazan por FKs compuestas `(organization_id, <fk>) → parent(organization_id, id)` (`MATCH SIMPLE`, `ON DELETE NO ACTION ON UPDATE NO ACTION`), sin dejar FKs duplicadas ni alterar `organization_id → organizations(id)`.
- [x] **CA-3:** Suite de integración PG18 verifica explícitamente `pg_constraint`, el rechazo `23503` en intentos cross-tenant incluso bajo conexión administradora (`BYPASSRLS`), `MATCH SIMPLE` con columnas en `NULL`, y mantiene 16/16 suites en verde.
- [x] **CA-4:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm check:openapi` y `pnpm build` pasan sin errores ni warnings; esquema y migraciones quedan alineados.

## 6. No-objetivos

- Tablas de Better Auth (`user`, `session`, `account`, `organization`, `member`, `invitation`) y tablas que solo referencian `organizations`.
- Cambios en API/Web/OpenAPI, inicio de **Slice 15 (App móvil)** o `git push` a `origin/dev` (se coordinan después de cerrar este frente).

## 7. Plan de slices ejecutables

- [x] **Slice 1 — Esquema Drizzle (`packages/db/src/schema/`)** _(CA-1, CA-2)_
- [x] **Slice 2 — Migración SQL `0022_composite_tenant_fks.sql` y `_journal.json`** _(CA-1, CA-2)_
- [x] **Slice 3 — Tests de integración PG18 y verificación completa** _(CA-3, CA-4)_
