---

title: "Oleada 1 — Hardening de seguridad, integridad financiera y fixes críticos"
status: done
gates: 2
tier: 2
updated: 2026-12-30
---

# Spec — Oleada 1: Hardening de seguridad, integridad financiera y fixes críticos

## 1. Objetivo

Cerrar las brechas críticas y de alta prioridad detectadas en la auditoría integral antes de avanzar hacia refactors mayores o salida a Producción Web: blindar autenticación, aislamiento multi-tenant y CI; eliminar errores silenciosos de multimoneda e idempotencia en comprobantes y pagos; corregir la pérdida silenciosa de datos en el diálogo de pago por lote; y resolver quick wins de accesibilidad, caché y tooling sin romper compatibilidad con los clientes existentes.

## 2. Contratos I/O y supuestos

### Decisiones cerradas por el responsable

- **Aislamiento multi-tenant de impuestos y umbrales:** `tax_rates` y `legal_thresholds` pasan a tener `organization_id` con RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY`) y backfill automático para todas las organizaciones existentes, manteniendo `/configuracion/impuestos` editable por cada Administrador dentro de su propia empresa.
- **Idempotencia en comprobantes:** `POST /api/v1/sales` y `POST /api/v1/purchases` aceptan header opcional `Idempotency-Key` (retrocompatible); cuando se envía, garantizan replay idempotente (`200`/`201` con el comprobante original) o `409 Conflict` si se reutiliza con distinto payload. `apps/web` siempre enviará `Idempotency-Key` en los formularios de nueva venta y nueva compra.
- **Multimoneda en Caja y conversión USD → PEN:** la tarjeta de Caja en Dashboard (`GET /api/v1/dashboard/today`) y el reporte `cash-today` (`GET /api/v1/reports/cash-today`) separan explícitamente los totales `PEN` y `USD` (siguiendo el mismo patrón de `banks`: `amountPen`/`amountUsd`, y totales por moneda en el reporte), sin mezclar dólares con soles. Se elimina el fallback silencioso 1:1 cuando un documento USD no tiene `exchangeRate`.
- **Alcance completo de Oleada 1:** incluye Seguridad/Auth/CI + Integridad financiera/BD + Bugs UX críticos de pagos por lote + Quick wins (`--input` contraste WCAG, `queryKeys`/invalidaciones, `biome.json` sin autofix peligroso, `*.tsbuildinfo` fuera de Git y `format: 'binary'` en OpenAPI de descarga de reportes).

### Versiones reales verificadas

- Node.js `24 LTS`, `pnpm@12.23.0`, PostgreSQL `18`, Drizzle ORM `0.45.4`, NestJS `12.6.3`, Better Auth `1.7.29`, Zod `4.6.7`, Biome `2.6.9`, TypeScript `6.0.3`.

### Impacto en BD, migraciones y compatibilidad

- **Migración versionada en `packages/db/drizzle/`:**
  - Añadir `organization_id` + backfill + índice/restricción anti-solapamiento de vigencias activas + políticas RLS en `tax_rates` y `legal_thresholds`.
  - Añadir columna `idempotency_key` nullable + índice único parcial `(organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL` en `sales` y `purchases`.
  - Reforzar la función/trigger `check_payment_allocation_invariants()` para exigir coincidencia de moneda entre pago y documento/obligación y fijar `SET search_path = public`.
- **Compatibilidad hacia atrás:**
  - `POST /sales` y `POST /purchases` siguen funcionando sin `Idempotency-Key` para clientes/tests existentes.
  - Los nuevos campos USD en `dashboard.cash` y `cash-today` son aditivos (no eliminan los campos PEN existentes).
  - La gestión de usuarios desde `/configuracion/equipo` (`UsersService.createUser`) debe seguir funcionando aunque el registro público HTTP `/api/auth/sign-up/email` quede bloqueado.

## 3. Casos borde e invariantes

- **Auth y secretos (fail-closed):**
  - En producción (`NODE_ENV === 'production'`), la API debe abortar el arranque si falta `BETTER_AUTH_SECRET` (o tiene `< 32` caracteres) o si falta `DATABASE_URL`.
  - Solicitudes HTTP públicas a `/api/auth/sign-up/email` y rutas mutadoras no autorizadas de `/api/auth/organization/*` deben ser rechazadas (`403`/`404`), sin romper el alta interna de usuarios ejecutada por un Administrador autenticado.
  - `trustedOrigins` no incluye orígenes localhost hardcodeados en producción.
- **Privacidad y cierre limpio:**
  - Logs HTTP (`pinoHttp`) redactan `req.headers.authorization`, `req.headers.cookie` y `res.headers["set-cookie"]`.
  - `main.ts` habilita `enableShutdownHooks()` para liberar pool de PostgreSQL y `pg-boss` ante `SIGTERM`.
  - `logoUrl` rechaza esquemas inseguros (`javascript:`, `data:`) y solo acepta `https:` (o `http:` en desarrollo) o rutas relativas seguras.
- **Aislamiento multi-tenant:**
  - Un cambio de tasa IGV o umbral legal hecho por el Admin de la Organización A nunca altera los valores visibles ni aplicados en la Organización B.
  - No pueden coexistir dos tasas o umbrales activos (`valid_to IS NULL`) del mismo `kind` (y moneda en umbrales) para la misma organización.
- **Integridad monetaria e idempotencia:**
  - Ninguna suma de Caja mezcla `PEN` y `USD`.
  - Ninguna conversión `USD → PEN` hace fallback silencioso 1:1 cuando falta `exchangeRate` (lanza error de dominio o reporta ausencia explícita según el flujo, sin sumar USD como PEN).
  - Asignar un pago en moneda `X` a una obligación/documento en moneda `Y` (`X ≠ Y`) es rechazado a nivel de base de datos por el trigger.
  - Reenviar `POST /sales` o `POST /purchases` con la misma `Idempotency-Key` e idéntico cuerpo devuelve el mismo comprobante sin avanzar el correlativo; con distinto cuerpo devuelve `409 Conflict`.
- **Experiencia en pago por lote y caché web:**
  - Un refetch en segundo plano de `openObligationsQuery` (por ejemplo al cambiar de pestaña y volver) nunca borra selecciones, montos manuales ni medios de pago ya editados en `batch-payment-dialog`.
  - Un error de red/5xx al confirmar un pago por lote muestra el mensaje de reintento seguro (mismo `idempotencyKey`, sin riesgo de doble cobro).
  - Abrir/cerrar caja invalida también `dashboard`; operaciones de obligaciones invalidan también `cash-sessions`; ambos diálogos de pago comparten la misma query key de configuración de medios de pago.
- **Seguridad CI y tooling:**
  - `protect-main-source.yml` pasa `github.head_ref` por `env:` (cero interpolación en `run:`), y ambos workflows declaran `permissions: contents: read`.
  - Nota operativa: `.github/workflows/protect-main-source.yml` es gestionado por `skill-workflow`; futuras ejecuciones de `swf update` podrían sobrescribirlo hasta que la plantilla upstream adopte el fix.
  - En `biome.json`, **no** aplicar autofix de `useMathMinMax` sobre comparaciones de fechas ISO string (produciría `NaN`).

## 4. No-objetivos

Quedan explícitamente fuera de esta Oleada 1:

- Descomposición de god-services en `apps/api` (`obligations`, `purchases`, `sales`, `reports-query`, `payments`) y componentes gigantes en `apps/web` (va en Oleada 2).
- Modularización completa de `packages/contract/src/openapi.ts` en `components.schemas` y migración de FKs simples a FKs compuestas `(organization_id, id)` (va en Oleada 2).
- Cambios de arquitectura de CI para ejecutar Testcontainers/Playwright, `@nestjs/throttler`, `helmet`, Sentry/OTel o runbook de producción (va en Oleada 3).
- Refactor de `packages/db/src/seed.ts` hacia subpath `./seed` si impacta scripts/tests fuera del alcance de seguridad de runtime (se confirma en Puerta 2).

## 5. Criterios de aceptación testeables

### Las 4 preguntas verificables

1. **¿Qué puede hacer el usuario/cliente?** Operar ventas, compras, pagos por lote, caja y configuración de impuestos/umbrales con aislamiento por empresa, reintentos seguros sin duplicar comprobantes, cifras multimoneda veraces y formularios que no pierden datos al volver a la pestaña.
2. **¿Qué resultado verificable obtiene?** Cada empresa ve y edita solo sus tasas/umbrales; los reintentos con `Idempotency-Key` no duplican comprobantes ni correlativos; Caja separa PEN/USD; la BD bloquea pagos cruzados de moneda; los secretos faltantes bloquean el arranque en producción; y `pnpm lint` / `typecheck` / `test` / integración / `build` pasan limpios.
3. **¿Qué invariantes, permisos o compatibilidad debe respetar?** RLS multi-org intacto (`NOBYPASSRLS`), `UsersService` funcional para Admin, compatibilidad retroactiva cuando no se envía `Idempotency-Key`, cero falsos positivos de Biome (`NaN` en fechas).
4. **¿Cómo se prueba cada criterio?** Tests unitarios en `packages/domain`, suites de integración con Postgres 18 (Testcontainers + 2 organizaciones), verificaciones en `apps/web` y `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.

### Lista de criterios

- [x] **CA-1 (Fail-closed auth/DB):** En modo `production`, arrancar sin `BETTER_AUTH_SECRET` válido o sin `DATABASE_URL` falla explícitamente al inicio; los logs HTTP redactan `authorization`, `cookie` y `set-cookie`; `enableShutdownHooks()` está activo.
- [x] **CA-2 (Superficie Better Auth):** Las rutas públicas `/api/auth/sign-up/email` y mutaciones directas de `/api/auth/organization/*` quedan bloqueadas para clientes externos, mientras el alta de usuarios desde `/api/v1/config/users` por un Admin sigue pasando en tests de integración.
- [x] **CA-3 (Aislamiento `tax_rates` y `legal_thresholds`):** Test de integración multi-org demuestra que un cambio de tasa IGV o umbral legal en Org A no afecta a Org B, y que la BD impide dos registros activos (`valid_to IS NULL`) simultáneos para la misma org y tipo.
- [x] **CA-4 (Validación `logoUrl` y CI seguro):** `logoUrl` con `javascript:` o `data:` responde `400`; `protect-main-source.yml` usa `env:` sin interpolación directa de `github.head_ref`; ambos workflows tienen `permissions: contents: read`.
- [x] **CA-5 (Integridad multimoneda y trigger):** Caja en Dashboard y reporte `cash-today` separan totales PEN y USD sin mezclarlos; `toPen` no devuelve USD como PEN 1:1 si falta `exchangeRate`; el trigger `check_payment_allocation_invariants()` rechaza asignar un pago USD a una obligación PEN (y viceversa) y fija `search_path = public`.
- [x] **CA-6 (Idempotencia ventas y compras):** Test de integración demuestra que repetir `POST /sales` y `POST /purchases` con igual `Idempotency-Key` e igual payload devuelve el mismo comprobante sin consumir correlativo extra, y con distinto payload responde `409`; `apps/web` envía `Idempotency-Key` al crear ventas y compras.
- [x] **CA-7 (UX pago por lote y caché web):** Un refetch de obligaciones abiertas no reinicia selecciones/montos/partes en `batch-payment-dialog`; errores de red/5xx muestran el mensaje de reintento seguro sin cambiar `idempotencyKey`; `queryKeys` centralizados e invalidaciones corregidas en caja y obligaciones.
- [x] **CA-8 (Quick wins accesibilidad, OpenAPI y tooling):** `--input` en `globals.css` sube a `#64748b` (contraste `≥ 3:1`); `GET /api/v1/reports/jobs/{jobId}/download` declara `format: 'binary'` en OpenAPI/`api-client`; `biome.json` migrado sin warnings peligrosos (`0` errores y warnings resueltos sin usar `Math.max` sobre strings ISO); `*.tsbuildinfo` ignorado y retirado del índice de Git.

## Decision challenge (Tier 2 — BD, Auth y Contratos)

- **Supuesto crítico 1:** Añadir `organization_id` a `tax_rates` y `legal_thresholds` requiere backfillear filas existentes hacia todas las organizaciones actuales (duplicando los registros globales previos por cada org en la migración) y asignar filas iniciales al crear nuevas organizaciones / correr seed.
  - _Evidencia:_ ambas tablas hoy no tienen `organization_id` y tienen 0 RLS (`packages/db/drizzle/0003_slice01_rls_and_grants.sql:22-23`), mientras la UI `/configuracion/impuestos` permite al Admin crear nuevas vigencias.
- **Supuesto crítico 2:** Bloquear el sign-up público HTTP en Better Auth no debe romper `UsersService.createUser` (`apps/api/src/config/users.service.ts:97`), que invoca `auth.api.signUpEmail(...)` server-side.
  - _Evidencia:_ verificado en `users.service.ts:97-105`; bloquear en capa HTTP/hook de request (o migrar al método interno de creación de usuario) evita regresión funcional.
- **Supuesto crítico 3:** Agregar `Idempotency-Key` como header opcional en `POST /sales` y `POST /purchases` evita romper tests o clientes existentes mientras protege 100% de las creaciones desde `apps/web`.
  - _Evidencia:_ aprobado explícitamente por el responsable del proyecto.
- **Veredicto:** `proceed` (sujeto a aprobación explícita de Puerta 1 y desdoble técnico en Puerta 2).

## Plan de slices / tareas (Puerta 2 — pendiente de aprobación para implementar)

Orden de dependencias: `Slice 1` (+ `Slice 2` en paralelo opcional) → `Slice 3` → `Slice 4` → `Slice 5` (cierre).

- [x] **Slice 1 — BD, RLS en impuestos/umbrales, trigger de moneda y `convertToPenStrict`** _(cubre CA-3, parte de CA-5 y base de CA-6)_
  - **Archivos exclusivos:**
    - `packages/domain/src/money.ts` (o helper `convertToPenStrict`), `packages/domain/src/index.ts`, `packages/domain/tests/money.test.ts`
    - `packages/db/src/schema/tax-rates.ts`, `packages/db/src/schema/legal-thresholds.ts` (añadir `organizationId` + índice único parcial `WHERE valid_to IS NULL`)
    - `packages/db/src/schema/sales.ts`, `packages/db/src/schema/purchases.ts` (añadir `idempotencyKey` nullable + índice único parcial `(organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL`)
    - `packages/db/drizzle/0020_oleada1_hardening_integrity.sql` + `packages/db/drizzle/meta/_journal.json` (backfill `tax_rates`/`legal_thresholds` por cada organización existente, `ENABLE`/`FORCE ROW LEVEL SECURITY` + política `org_isolation`, columnas/índices `idempotency_key`, y `check_payment_allocation_invariants()` con validación de coincidencia de moneda + `SET search_path = public`)
    - `packages/db/src/seed.ts` (sembrar `tax_rates` y `legal_thresholds` por cada organización)
    - `apps/api/src/config/tax-and-thresholds.controller.ts`, `apps/api/src/config/payment-methods.service.ts` (y revisar `config.audit-log.service.ts` si revierte tasas/umbrales): `withOrganization(...)` en GET/POST, `organizationId` en queries/inserts y `parseIgvRate` en lugar de `Number.parseFloat`
    - Tests: `apps/api/tests/integration/config-slice01.integration.test.ts` (aislamiento multi-org de tasas/umbrales y unicidad `valid_to IS NULL`) + caso de moneda cruzada en `payments-slice05.integration.test.ts` / `batch-payments-slice14.integration.test.ts`
  - **Verificación:** `pnpm --filter @gestion-comercial/domain test`, `pnpm --filter @gestion-comercial/db build`, suites de integración de `config-slice01` y `payments`/`batch-payments`.

- [x] **Slice 2 — Hardening Auth/Runtime API, validación `logoUrl` y CI seguro** _(cubre CA-1, CA-2, CA-4)_
  - **Archivos exclusivos:**
    - `apps/api/src/auth/better-auth.config.ts` (fail-closed `BETTER_AUTH_SECRET` >= 32 chars en `production`, `trustedOrigins` limpio en `production`, `organizationPlugin({ allowUserToCreateOrganization: false })`)
    - `apps/api/src/db/database.module.ts` (fail-closed si falta `DATABASE_URL` en `production`)
    - `apps/api/src/app.factory.ts` (middleware bloqueando `POST /api/auth/sign-up/email` y mutaciones directas de `/api/auth/organization/*` para tráfico HTTP externo sin romper `auth.api.signUpEmail` en `UsersService`; `pinoHttp` con `redact` de `authorization`, `cookie`, `set-cookie`)
    - `apps/api/src/main.ts` (`app.enableShutdownHooks()`)
    - `packages/contract/src/config.ts` (validación estricta de `logoUrl` rechazando `javascript:`/`data:`)
    - `.github/workflows/protect-main-source.yml` (`HEAD_REF` vía `env:` + `permissions: contents: read`) y `.github/workflows/ci.yml` (`permissions: contents: read`)
    - Tests: `apps/api/tests/integration/rls-and-auth.integration.test.ts` (bloqueo de sign-up público y org mutator, verificación fail-closed) + verificación `setup-users-slice11.integration.test.ts` + `logoUrl` inválido (`400`) en `config-slice01.integration.test.ts`
  - **Verificación:** suites de integración `rls-and-auth`, `setup-users-slice11`, `config-slice01`.

- [x] **Slice 3 — Multimoneda en Caja, `toPen` estricto, idempotencia en Ventas/Compras y OpenAPI binario** _(cubre CA-5, CA-6 y parte OpenAPI de CA-8)_
  - **Archivos exclusivos:**
    - `packages/contract/src/dashboard.ts` (`amountUsd: MoneyStringSchema.nullable()` aditivo en `DashboardCashCardSchema`)
    - `packages/contract/src/reports.ts` (totales `USD` aditivos en `CashTodayReportSchema` sin romper campos `PEN`)
    - `packages/contract/src/openapi.ts` (header opcional `Idempotency-Key` en `POST /sales` y `POST /purchases`, y `format: 'binary'` en `GET /api/v1/reports/jobs/{jobId}/download`)
    - Regenerados: `apps/api/spec.json`, `packages/api-client/src/generated/**`
    - `apps/api/src/sales/sales.controller.ts`, `apps/api/src/sales/sales.service.ts` (soporte `Idempotency-Key` opcional con replay idéntico y `409` en conflicto de payload)
    - `apps/api/src/purchases/purchases.controller.ts`, `apps/api/src/purchases/purchases.service.ts` (soporte `Idempotency-Key` opcional con replay idéntico y `409` en conflicto de payload)
    - `apps/api/src/dashboard/dashboard.service.ts`, `apps/api/src/reports/reports-query.service.ts`, `apps/api/src/reports/report-export.mapper.ts`, `apps/api/src/obligations/obligations.service.ts` (separar PEN/USD en Caja y sustituir las 3 copias de `toPen`/`toPenAmount` por `convertToPenStrict`)
    - Tests: `sales-slice04.integration.test.ts`, `purchases-slice07.integration.test.ts`, `dashboard-slice08.integration.test.ts`, `reports-slice10.integration.test.ts`
  - **Verificación:** `pnpm openapi:export`, `pnpm --filter @gestion-comercial/api-client build`, suites de integración `sales-slice04`, `purchases-slice07`, `dashboard-slice08`, `reports-slice10`.

- [x] **Slice 4 — Fixes UX pagos por lote, `Idempotency-Key` web, `queryKeys` y contraste WCAG** _(cubre CA-7 y parte CSS de CA-8)_
  - **Archivos exclusivos:**
    - `apps/web/src/lib/query-keys.ts` _(nuevo)_ — keys centralizadas (`paymentMethodsConfig`, `dashboard`, `cashSessions`, `obligations`)
    - `apps/web/src/lib/api.ts` — soporte `idempotencyKey` en `createSale` y `createPurchase` + alineación con cliente regenerado
    - `apps/web/src/components/payments/batch-payment-dialog.tsx` — inicialización estable por `(open, selectedCounterpartyId, selectedCurrency)` con `useRef`; mensaje obligatorio de reintento seguro en errores de red/5xx conservando `idempotencyKey`; `queryKeys.paymentMethodsConfig`
    - `apps/web/src/components/payments/record-payment-dialog.tsx` — unificar a `queryKeys.paymentMethodsConfig`
    - `apps/web/src/components/cash/cash-session-view.tsx` — invalidar `dashboard` al abrir/cerrar caja
    - `apps/web/src/components/obligations/obligations-view.tsx` — invalidar `cash-sessions` en todas las mutaciones
    - `apps/web/src/components/sales/new-sale-form.tsx` y `apps/web/src/components/purchases/new-purchase-form.tsx` — generar y enviar `Idempotency-Key` estable en reintentos
    - `apps/web/src/components/dashboard/daily-summary-view.tsx` y `apps/web/src/components/reports/report-detail-view.tsx` — renderizar totales USD en Caja cuando existan cuentas USD
    - `apps/web/src/app/globals.css` — subir `--input` a `#64748b` (`4.76:1 ≥ 3:1`)
  - **Verificación:** `pnpm --filter @gestion-comercial/web typecheck`, `pnpm --filter @gestion-comercial/web build` y validación E2E/visual de pagos por lote y ventas/compras.

- [x] **Slice 5 — Limpieza Biome, `*.tsbuildinfo` fuera de Git y cierre integral** _(cubre CA-8 y cierre)_
  - **Archivos exclusivos:**
    - `biome.json` (migrar `linter.rules.recommended` a sintaxis vigente de Biome 2.6.9)
    - `.gitignore` (añadir `*.tsbuildinfo`) + retirar `apps/web/tsconfig.tsbuildinfo` del índice (`git rm --cached apps/web/tsconfig.tsbuildinfo`)
    - Limpieza de warnings seguros: `noUnusedImports` (3), `useOptionalChain` (4), `noUselessSwitchCase` (6), `noUselessFragments` (2), y `biome-ignore` justificado en `globals.css:55-58` (`prefers-reduced-motion`) y en los 3 falsos positivos `useMathMinMax` sobre fechas ISO (`config.audit-log.service.ts:393`, `tax-and-thresholds.controller.ts:79,171` — **nunca** convertir a `Math.max`)
  - **Verificación final completa:** `pnpm lint` (0 errors, 0 warnings), `pnpm typecheck`, `pnpm test`, `pnpm --filter @gestion-comercial/api test:integration`, `pnpm build`, actualizar spec a `status: done` y preparar guía Git sin ejecutar commit/push.
