---

title: "Oleada 2A — BD, Contratos OpenAPI y Refactorización Backend API"
status: done
gates: 2
tier: 2
updated: 2026-12-30
---

# Spec — Oleada 2A: BD, Contratos OpenAPI y Refactorización Backend API

## 1. Objetivo

Eliminar la deuda estructural, los cuellos de botella de rendimiento y la duplicación transversal en la capa de datos, contratos y backend (`packages/db`, `packages/domain`, `packages/contract`, `packages/api-client`, `apps/api`) manteniendo 100% intactos los contratos HTTP existentes y logrando **15/15 suites de integración PG18 en verde** en un solo commit limpio en `dev`, antes de pasar a Oleada 2B (Frontend/UI-UX).

## 2. Contratos I/O y supuestos

### Decisiones cerradas por el responsable

- **Separación de commits:** Oleada 2 se ejecuta en dos entregas atómicas: **Oleada 2A** (BD, Contratos OpenAPI y Refactor Backend API) y luego **Oleada 2B** (Refactor Frontend, UI/UX y Accesibilidad).
- **Migración BD `0021` (sin FKs compuestas aún):** incluir índices respaldados por queries reales (y quitar el índice redundante en `cash_adjustments`), `CHECK` constraints aritméticos/de estado faltantes, triggers `BEFORE UPDATE OR DELETE` en tablas append-only, endurecimiento del trigger de `payment_receipts` y revocar `DELETE` en `voucher_series` para `app_user`. Las FKs compuestas `(organization_id, id)` se difieren a una migración dedicada posterior.
- **Advisory locks granulares:** centralizar el locking en un helper compartido en `apps/api/src/common/` y reemplazar el magic number global único `4004` por claves granulares por dominio/entidad (ventas/secuencias, compras, pagos/obligaciones, recibos), preservando el orden determinístico `FOR UPDATE` por UUID para evitar deadlocks.
- **Suite PG18 completa (15/15):** corregir el test preexistente `datatable-pagination.integration.test.ts` (que hardcodea `creditDueDate: '2026-12-21'`) para usar fechas relativas a `today`.

### Versiones reales verificadas

- Node.js `24 LTS`, `pnpm@12.23.0`, PostgreSQL `18`, Drizzle ORM `0.45.4`, NestJS `12.6.3`, Zod `4.6.7`, `zod-openapi`, `@hey-api/openapi-ts@0.99.0`, Vitest `5.1.2`, Biome `2.6.9`.

### Impacto en BD, contratos y compatibilidad

- **Migración versionada `0021_oleada2a_indexes_checks_append_only.sql`:** aditiva (índices, `CHECK` constraints compatibles con datos válidos actuales, triggers append-only, revocación de `DELETE` en `voucher_series`, eliminación del índice redundante `cash_adjustments_org_session_idx`).
- **Contratos API (`packages/contract` + `apps/api/spec.json` + `packages/api-client`):**
  - Modularizar `packages/contract/src/openapi.ts` en módulos de rutas por dominio y registrar schemas reutilizables en `components.schemas` (`$ref`) reduciendo drásticamente el tamaño de `spec.json` y `types.gen.ts` sin romper rutas, `operationId` ni firmas de `@gestion-comercial/api-client` consumidas por `apps/web`.
  - Corregir schemas menores (`payment-receipts.ts` montos con `MoneyStringSchema`, `config.ts:214` con `PositiveMoneyStringSchema`).
  - Añadir metadata `truncated` / `totalCount` aditiva donde `cash-flow` recortaba silenciosamente a 500 movimientos (sin romper los campos existentes).
- **Separación de `seed.ts` en `packages/db`:** exponer `./seed` como subpath dedicado en `packages/db/package.json` y retirar `seedDatabase` del barrel runtime `packages/db/src/index.ts` (actualizando imports en tests/scripts) para desacoplar `better-auth` y datos de prueba del runtime API.

## 3. Casos borde e invariantes

- **Cero regresiones de comportamiento observable:** todos los endpoints `/api/v1/*`, códigos HTTP, reglas CASL, RLS multi-org (`NOBYPASSRLS`) y replays idempotentes mantienen su comportamiento contractual actual.
- **Invariantes de locking y concurrencia:**
  - Operaciones de un dominio (p. ej. registrar ventas) no quedan serializadas contra operaciones de otro dominio independiente, mientras que los flujos que comparten entidades (p. ej. pagos vs anulación de venta, recibos `RP-XXXXXX` concurrentes, lotes multi-comprobante) siguen protegidos por locks consistentes y `FOR UPDATE` ordenado por UUID.
  - `issueReceiptInTx` adquiere lock propio para su correlativo `RP-XXXXXX` sin depender implícitamente de que el llamador sostenga un lock global.
  - `voidSale` y `reversePayment` respetan locking consistente y orden determinístico.
- **Paginación, SQL y N+1:**
  - Cursor pagination funciona de forma coherente cuando `sortBy` o `sortDir` cambian en `obligations`, `sales`, `purchases` y `cash-sessions` (sin omitir ni duplicar filas).
  - `dashboard.getToday`, `reports-query` (`buildCashToday`, `buildCashFlow`) y `obligations.payObligation` eliminan escaneos históricos innecesarios en memoria y bucles N+1, delegando sumas a SQL (`SUM(...) GROUP BY`).
  - `listObligations`, `sales.list` y `purchases.list` con `paymentStatus` no cargan tablas completas sin acotar a memoria cuando el filtro/paginación puede resolverse en SQL.
- **Invariantes BD y dominio:**
  - `ledger_entries`, `config_audit_log`, `payment_allocations` y `cash_adjustments` rechazan `UPDATE` y `DELETE` también a nivel de trigger (defensa en profundidad más allá de `GRANT`).
  - `payment_receipts` solo permite mutar `voided_at`/`voided_reason` durante la transición única `issued -> voided`.
  - `packages/domain` rechaza fechas imposibles como `2026-02-31`, valida rangos de tasas en `calculateRmtRentAdvance` y centraliza helpers duplicados hoy en servicios API (`diffCalendarDays`, `getEffectivePaymentMethodLabel`, `addDaysIsoDate`, `limaDayStartUtc`/`EndUtc`, `documentSign`/`signedMoney`).
  - `report-export.mapper.ts` valida finitud (`Money.fromString` / `Number.isFinite`) antes de escribir celdas numéricas en Excel.

## 4. No-objetivos

Quedan explícitamente fuera de Oleada 2A:

- Refactorización de componentes web, `data-table.tsx`, `api.ts`, drawer `Sheet`, áreas táctiles `44×44px` y copy web (corresponde a **Oleada 2B**).
- FKs compuestas `(organization_id, id)` en las 7 tablas tenant (diferidas a migración dedicada).
- CI con Testcontainers/Playwright, `helmet`, `@nestjs/throttler`, Sentry/OTel y runbook de producción (corresponde a **Oleada 3**).
- Cambios en `apps/mobile` o emisión CPE SUNAT.

## 5. Criterios de aceptación testeables

### Las 4 preguntas verificables

1. **¿Qué puede hacer el usuario/cliente?** Operar los mismos flujos comerciales y financieros con respuestas más rápidas en dashboard/listados/reportes, paginación confiable con cualquier ordenamiento, mayor resistencia a concurrencia y un contrato OpenAPI compacto y mantenible.
2. **¿Qué resultado verificable obtiene?** `spec.json` con `components.schemas` (`$ref`) y menor peso; migración `0021` con índices/CHECK/triggers append-only aplicada y probada; god-services descompuestos y helpers duplicados unificados sin `4004` hardcodeado; **15/15** suites de integración PG18, `lint`, `typecheck`, `test` y `build` en verde.
3. **¿Qué invariantes, permisos o compatibilidad debe respetar?** Cero cambios rompientes en endpoints/cliente consumido por `apps/web`; RLS + CASL intactos; triggers append-only efectivos; `packages/db` runtime desacoplado de `seed.ts`.
4. **¿Cómo se prueba cada criterio?** Tests unitarios en `packages/domain`, las **15/15 suites de integración PG18** (incluyendo nuevos casos de triggers append-only, cursor con ordenamiento alterno, concurrencia de locks y `datatable-pagination` corregido), `pnpm openapi:export`, `pnpm lint`, `pnpm typecheck`, `pnpm test` y `pnpm build`.

### Lista de criterios

- [x] **CA-1 (Migración BD `0021` y subpath `./seed`):** Migración `0021` crea índices faltantes, elimina `cash_adjustments_org_session_idx`, añade `CHECK` constraints y triggers `BEFORE UPDATE OR DELETE` en tablas append-only, endurece `guard_payment_receipt_immutability()`, revoca `DELETE` en `voucher_series` y pasa en BD vacía (Testcontainers) y poblada; `seedDatabase` se exporta solo vía `@gestion-comercial/db/seed`.
- [x] **CA-2 (OpenAPI modular y `components.schemas`):** `packages/contract/src/openapi.ts` queda modularizado en `paths/*.ts` con schemas registrados en `components.schemas` (`> 0` schemas reutilizados por `$ref`), manteniendo las 52 rutas y generando `@gestion-comercial/api-client` compatible con `apps/web`.
- [x] **CA-3 (Rendimiento SQL, N+1 y cursor):** Se eliminan los N+1 de `obligations.payObligation` y `reports-query.buildCashToday`, las cargas completas de ledger histórico en `buildCashToday`/`buildCashFlow` y el escaneo histórico completo en `dashboard.getToday`; `cash-flow` expone `truncated` / `totalCount`; la paginación por cursor respeta `sortBy`/`sortDir` en `obligations`, `sales`, `purchases` y `cash-sessions`.
- [x] **CA-4 (Locking granular y helpers transversales):** El magic number `4004` desaparece y se reemplaza por un helper de locking granular por dominio/entidad (con lock propio en `issueReceiptInTx` y `FOR UPDATE` ordenado en `reversePayment`/`voidSale`); las copias duplicadas de `loadActiveThresholds`, `resolveTargetAccount`, `sumSettledAllocationsForObligation`, `requireIdempotencyKey` y `isPgUniqueViolation`/`isPgTriggerException` quedan unificadas en módulos compartidos.
- [x] **CA-5 (Descomposición de god-services y dominio limpio):** Los 6 servicios más grandes (`obligations`, `purchases`, `sales`, `reports-query`, `payments`, `report-export.mapper` + renderer PDF de `payment-receipts`) quedan descompuestos en handlers/builders/mappers cohesivos según Clean Code; la lógica de dominio filtrada (`diffCalendarDays`, `getEffectivePaymentMethodLabel`, calendario Lima, fechas ISO válidas en `installments`, validación de tasas RMT y `toNumber` seguro en Excel) queda consolidada en `packages/domain` y `apps/api`.
- [x] **CA-6 (Calidad integral 15/15):** `datatable-pagination.integration.test.ts` usa fechas relativas y pasan **15/15 suites de integración PG18**, más `pnpm lint` (0 errores, 0 warnings), `pnpm typecheck`, `pnpm test` y `pnpm build`.

## Decision challenge (Tier 2 — Migración BD, Locking y Contratos)

- **Supuesto crítico 1:** Los nuevos `CHECK` constraints y triggers append-only de la migración `0021` no deben fallar contra filas legítimas existentes ni contra el flujo de reversión (`payments.status = 'reversed'` o `payment_receipts.status = 'voided'`).
  - _Evidencia:_ `ledger_entries`, `config_audit_log`, `payment_allocations` y `cash_adjustments` ya tienen solo `GRANT SELECT, INSERT` para `app_user` (`0003`, `0005`, `0011`, `0013`), y `payment_receipts` solo cambia `status`/`voided_at`/`voided_reason` en transición única `issued -> voided`.
- **Supuesto crítico 2:** Reemplazar el lock asesor global `4004` por locks granulares por dominio no debe abrir race conditions entre operaciones que sí compiten sobre las mismas filas (p. ej. cobrar y anular una misma venta, o emitir dos recibos `RP-XXXXXX` simultáneos).
  - _Evidencia:_ las operaciones sobre la misma venta/compra/obligación comparten lock de fila `FOR UPDATE` ordenado por UUID y los contadores de correlativo (`voucher_series` / `receipt_number`) usan su propio lock dedicado por `(org_id, recurso)`.
- **Supuesto crítico 3:** Registrar `$ref` en `components.schemas` con `zod-openapi` cambia la estructura interna de `apps/api/spec.json`, pero `@hey-api/openapi-ts` puede generar nombres de tipos distintos si los IDs no se alinean con los nombres que ya consume `apps/web/src/lib/api.ts`.
  - _Evidencia:_ se validará en el mismo slice con `pnpm openapi:export`, regeneración de `api-client` y `pnpm typecheck` + `pnpm build` de todo el monorepo (incluido `apps/web`).
- **Veredicto:** `proceed` (sujeto a aprobación de Puerta 1 y desdoble técnico en Puerta 2).

## Plan de slices / tareas (Puerta 2 — completado)

Orden de dependencias: `Slice 1` + `Slice 2` + `Slice 3` (paralelizables o secuenciales) → `Slice 4` → `Slice 5` → `Slice 6` (cierre 15/15).

- [x] **Slice 1 — Dominio puro: fechas ISO estrictas, tasas RMT y helpers de calendario/signo** _(cubre parte de CA-5)_
  - **Archivos exclusivos:**
    - `packages/domain/src/date-utils.ts` _(nuevo)_: `parseValidIsoDateUtc`, `addDaysIsoDate`, `limaDayStartUtc`, `limaDayEndUtc`, `formatDisplayDate`, `documentSign`, `signedMoney`
    - `packages/domain/src/installments.ts`: usar `parseValidIsoDateUtc` / `addDaysIsoDate` para rechazar fechas imposibles (p. ej. `2026-02-31`)
    - `packages/domain/src/reports.ts`: validar rango `[0, 1)` de `reducedRate` / `exceededRate` en `calculateRmtRentAdvance` y reutilizar `date-utils.ts`
    - `packages/domain/src/index.ts`: exportar nuevos helpers
    - Tests: `packages/domain/tests/installments.test.ts`, `packages/domain/tests/reports.test.ts`, `packages/domain/tests/date-utils.test.ts` _(nuevo)_
  - **Verificación:** `pnpm --filter @gestion-comercial/domain test` y `pnpm --filter @gestion-comercial/domain build`.

- [x] **Slice 2 — Migración BD `0021` (índices, `CHECK`, triggers append-only) y subpath `@gestion-comercial/db/seed`** _(cubre CA-1)_
  - **Archivos exclusivos:**
    - `packages/db/src/schema/ledger-entries.ts`, `sales.ts`, `purchases.ts`, `payments.ts`, `payment-obligations.ts`, `payment-receipts.ts`, `cash-sessions.ts`, `cash-adjustments.ts` (eliminar índice redundante `cash_adjustments_org_session_idx`), `auth.ts` (`UNIQUE(organization_id, user_id)` en `member`)
    - `packages/db/drizzle/0021_oleada2a_indexes_checks_append_only.sql` + `packages/db/drizzle/meta/_journal.json`: índices faltantes, `DROP INDEX IF EXISTS "cash_adjustments_org_session_idx"`, `CHECK` constraints aritméticos/de estado (`cash_sessions`, `sales`, `purchases`, `payment_receipts`), función/triggers `guard_append_only_row()` (`BEFORE UPDATE OR DELETE`) en `ledger_entries`, `config_audit_log`, `payment_allocations`, `cash_adjustments`, endurecimiento de `guard_payment_receipt_immutability()` (`SET search_path = public` y transición estricta `issued -> voided`), `REVOKE DELETE ON voucher_series FROM app_user` y `REVOKE EXECUTE ON FUNCTION resolve_organization_id(uuid) FROM PUBLIC`
    - `packages/db/package.json` (export subpath `./seed`) y `packages/db/src/index.ts` (quitar re-export de `seedDatabase` / `SeedResult`)
    - `apps/api/tests/integration/*.integration.test.ts` (actualizar los 15 imports de `seedDatabase`/`SeedResult` a `@gestion-comercial/db/seed`)
  - **Verificación:** `pnpm --filter @gestion-comercial/db build` + `pnpm --filter @gestion-comercial/api typecheck`.

- [x] **Slice 3 — Modularización OpenAPI (`paths/*.ts` + `components.schemas` `$ref`) y contratos menores** _(cubre CA-2)_
  - **Archivos exclusivos:**
    - `packages/contract/src/payment-receipts.ts` (montos con `MoneyStringSchema`), `packages/contract/src/config.ts` (`PositiveMoneyStringSchema` en `CreateLegalThresholdBodySchema`), `packages/contract/src/reports.ts` (`movementsTruncated: z.boolean()`, `totalMovementsCount: z.number().int().nonnegative()` aditivos en `CashFlowReportSchema`)
    - `packages/contract/src/openapi/` _(nuevos módulos)_: `helpers.ts` y `paths/*.ts` por dominio + `packages/contract/src/openapi.ts` reducido a ensamblador con schemas registrados vía `.meta({ id })` en `components.schemas`
    - Regenerados: `apps/api/spec.json`, `packages/api-client/src/generated/**`
  - **Verificación:** `pnpm --filter @gestion-comercial/contract build`, `pnpm openapi:export`, verificar `components.schemas` > 0 y 52 rutas en `spec.json`, `pnpm --filter @gestion-comercial/api-client generate && build`, y `pnpm --filter @gestion-comercial/web typecheck`.

- [x] **Slice 4 — Helpers transversales y locking granular en `apps/api/src/common/`** _(cubre CA-4)_
  - **Archivos exclusivos:**
    - `apps/api/src/common/pg-errors.ts` _(nuevo)_: `isPgUniqueViolation`, `isPgTriggerException` (actualizar callers desde `config/config.mappers.ts`)
    - `apps/api/src/common/idempotency.ts` _(nuevo)_: `requireIdempotencyKey`, `normalizeOptionalIdempotencyKey` con error estructurado consistente
    - `apps/api/src/common/advisory-locks.ts` _(nuevo)_: enum/constantes de dominio (`SALES_SEQUENCE`, `PURCHASES`, `PAYMENTS_OBLIGATIONS`, `RECEIPT_SEQUENCE`) y `acquireDomainLock(tx, orgId, domain)` (cero magic number `4004`)
    - `apps/api/src/common/cursor.ts` _(nuevo)_: codec de cursor `(sortBy, sortDir, primaryValue, id)` con `lastIndexOf('|')`
    - `apps/api/src/common/financial-helpers.ts` _(nuevo)_: `loadActiveThresholds` (siempre ordenado + `.trim()`), `resolveIgvRateForDate`, `sumSettledAllocationsForObligations` (batch `GROUP BY`), `resolveTargetAccount` (con regla de `cashier` integrada)
    - `apps/api/src/payment-receipts/payment-receipts.service.ts`: usar `acquireDomainLock(..., RECEIPT_SEQUENCE)` en `issueReceiptInTx` y extraer `apps/api/src/payment-receipts/receipt-pdf.renderer.ts` _(nuevo)_
  - **Verificación:** `pnpm --filter @gestion-comercial/api typecheck` y confirmar `0` ocurrencias de `4004` en `apps/api/src/`.

- [x] **Slice 5 — Rendimiento SQL, N+1, cursor multi-sort y descomposición de god-services (`apps/api`)** _(cubre CA-3 y CA-5)_
  - **Archivos exclusivos:**
    - `apps/api/src/dashboard/dashboard.service.ts`: acotar queries a ventas de hoy + obligaciones abiertas/parciales y reutilizar `@gestion-comercial/domain`
    - `apps/api/src/reports/`: descomponer `reports-query.service.ts` en `builders/` (`cash-reports.builder.ts`, `aging-reports.builder.ts`, `period-reports.builder.ts`, `tax-reports.builder.ts`) con agregación SQL (`SUM(...) GROUP BY`), sin N+1 por sesión abierta y con `movementsTruncated`/`totalMovementsCount` en `cash-flow`; dividir `report-export.mapper.ts` en `mappers/spreadsheet-report.mapper.ts` y `mappers/pdf-report.mapper.ts` con `safeMoneyToNumber`
    - `apps/api/src/obligations/`: extraer `obligations-pay.handler.ts`, `obligations-batch-pay.handler.ts`, `obligations-hydration.helper.ts`; eliminar N+1 en `payObligation` y usar `common/cursor.ts` + `common/financial-helpers.ts`
    - `apps/api/src/sales/`: extraer `sales-create.handler.ts`; usar `common/cursor.ts`, `common/advisory-locks.ts` (incluyendo locking consistente en `voidSale`) y `common/financial-helpers.ts`
    - `apps/api/src/purchases/`: extraer `purchases-payment.handler.ts`; usar `common/cursor.ts`, `common/advisory-locks.ts` y `common/financial-helpers.ts`
    - `apps/api/src/payments/`: extraer `payments-create.handler.ts` y `payments-reverse.handler.ts` (con `FOR UPDATE` ordenado por UUID en `reversePayment`); usar `common/advisory-locks.ts` y `common/financial-helpers.ts`
    - `apps/api/src/cash-sessions/cash-sessions.service.ts`: usar `common/cursor.ts` y `common/idempotency.ts`
  - **Verificación:** `pnpm --filter @gestion-comercial/api build` y `pnpm --filter @gestion-comercial/api typecheck`.

- [x] **Slice 6 — Fix `datatable-pagination`, tests nuevos y verificación integral 15/15** _(cubre CA-6 y cierre)_
  - **Archivos exclusivos:**
    - `apps/api/tests/integration/datatable-pagination.integration.test.ts` (fechas relativas `addDaysIsoDate(businessDate(), i + 1)` + aserción de cursor con `sortBy` alterno)
    - Nuevos casos de integración: triggers append-only (`accounts-ledger-slice02.integration.test.ts`), `movementsTruncated`/`totalMovementsCount` (`reports-slice10.integration.test.ts`), emisión concurrente de recibos `RP-XXXXXX` (`payment-receipts-slice13.integration.test.ts`)
  - **Verificación final completa:** `pnpm lint` (0 errors, 0 warnings), `pnpm typecheck`, `pnpm test`, **15/15 suites PG18** (`pnpm --filter @gestion-comercial/api test:integration`), `pnpm build`, marcar spec `status: done` y entregar guía Git sin ejecutar commit/push.
