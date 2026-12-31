---

title: "Oleada 3 — Endurecimiento para Producción Web, CI y Observabilidad"
status: done
gates: 2
tier: 2
updated: 2026-12-30
---

# Spec — Oleada 3: Endurecimiento para Producción Web, CI y Observabilidad

## 1. Objetivo

Dejar `gestion-comercial` listo para operar en **Producción Web** con defensas HTTP activas (`helmet`, rate limiting, headers en Next.js), observabilidad ligera (`X-Request-Id` en logs estructurados y probes `/health/live` & `/health/ready` sin SDK SaaS externo), contenedores e infraestructura sin credenciales por defecto, unit tests de `auth`/`contract`, race tests `Promise.all` sobre un contenedor PG18 compartido, **CI completo en GitHub Actions** (frescura OpenAPI, integración PG18 y Playwright E2E contra `next start`), runbook productivo y alineación documental de Slices 12–16, en **1 commit local en `dev`**.

## 2. Las 4 preguntas verificables

1. **¿Qué puede hacer el operador / equipo técnico?**
   - Desplegar API y Web con cabeceras de seguridad, rate limiting, probes de liveness/readiness y contenedores que rechazan arrancar si faltan secretos obligatorios.
   - Trazar solicitudes HTTP con `X-Request-Id` en logs estructurados y ofrecer páginas de error amigables en lenguaje MYPE.
   - Validar automáticamente cada push/PR en CI: lint, typecheck, unit tests (`domain`, `copy`, `auth`, `contract`), frescura OpenAPI/`api-client`, integración PG18 con race tests y Playwright E2E contra build productivo.
   - Ejecutar backups, restores y despliegues seguros con `docs/runbook-produccion.md` y consultar Slices 12–16 alineados.
2. **¿Qué resultado verificable obtiene?**
   - API endurecida (`helmet`, sin `x-powered-by`, `trust proxy`, `429` RFC 9457, `type: 'about:blank'`, `instance: request.path`), Web con security headers, reportes con tope de 366 días, directorio privado `0o700`, errores sanitizados y neutralización de fórmulas Excel (`CWE-1236`).
   - `/api/v1/health/live` y `/api/v1/health/ready` (DB + `pg-boss`) conservando `/api/v1/health`.
   - `error.tsx`, `global-error.tsx` y `not-found.tsx` en lenguaje claro MYPE.
   - Suites unitarias en `packages/auth` y `packages/contract`, contenedor PG18 compartido con BDs clonadas aisladas y suite `production-hardening-and-races`.
   - Pipeline CI con `verify`, `integration` y `e2e` contra `next start` con trazas/screenshots en fallo.
   - `compose.prod.yaml` con `:?`, `init-db.prod.sh` sin password hardcodeado, `HEALTHCHECK` y `prod-deps` en Dockerfiles.
3. **¿Qué invariantes, permisos o compatibilidad debe respetar?**
   - Sin regresiones en `/api/v1/health` ni contratos HTTP existentes; rate limiting relajado en `NODE_ENV=test` salvo `ENABLE_RATE_LIMIT_IN_TEST=true`.
   - `infra/compose.yaml` local intacto; nunca ejecutar seeds contra producción.
   - `app_user` (`NOBYPASSRLS`) creado en producción vía `APP_DB_PASSWORD`; glosario MYPE respetado en todo texto visible.
4. **¿Cómo se prueba cada criterio?**
   - `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, frescura OpenAPI, `pnpm test:integration` (16/16 PG18), `docker compose -f infra/compose.prod.yaml config` (fallo sin env y éxito con env) y Playwright E2E sobre specs estabilizados.

## 3. `decision-challenge`

| Supuesto crítico                           | Evidencia / Riesgo                                    | Mitigación                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Contenedor PG18 compartido entre 16 suites | Riesgo de fuga de estado o interferencia de `pg-boss` | Clonar BD aislada por archivo desde `gestion_comercial_template` con `DROP DATABASE ... WITH (FORCE)` en cleanup |
| `@nestjs/throttler` en API                 | Posibles falsos `429` en tests rápidos                | Límites diferenciados + skip controlado en `NODE_ENV=test` salvo `ENABLE_RATE_LIMIT_IN_TEST=true`                |
| Playwright E2E en CI                       | Selectores frágiles y tiempos de arranque             | Estabilizar selectores en `auth-flow`, `payments-slice05`, `purchases-slice07`; correr contra `next start`       |
| Variables `:?` en `compose.prod.yaml`      | Falla si faltan variables en prod                     | Documentado en `.env.prod.example` y `docs/runbook-produccion.md`; `compose.yaml` dev intacto                    |

- **Veredicto:** **`proceed`**.

## 4. Criterios de aceptación

- [x] **CA-1 (Hardening HTTP, reportes y probes):** `helmet`, sin `x-powered-by`, `trust proxy`, `X-Request-Id`, `@nestjs/throttler` + rate limit `/api/auth/sign-in*` (`429` RFC 9457), `/health/live` & `/health/ready` (DB + `pg-boss`), Web security headers, reportes (366 días, `0o700`, errores sanitizados, neutralización `CWE-1236`).
- [x] **CA-2 (Resiliencia UI Web):** `error.tsx`, `global-error.tsx` y `not-found.tsx` con copy MYPE y targets `min-h-11`.
- [x] **CA-3 (Unit tests y concurrencia PG18):** tests en `packages/auth` y `packages/contract`, contenedor PG18 compartido y race tests `Promise.all` en `production-hardening-and-races`.
- [x] **CA-4 (CI real y Playwright productivo):** scripts `test:integration`, `test:e2e`, `check:openapi`; `playwright.config.ts` con `retries`/`trace`/`screenshot`/`start-standalone.mjs`; selectores estabilizados; `ci.yml` con jobs `verify`, `integration` y `e2e`.
- [x] **CA-5 (Contenedores e infraestructura prod):** `init-db.prod.sh`, `compose.prod.yaml` con `:?` y `/health/ready`, `.env.prod.example`, `HEALTHCHECK` y `prod-deps` en Dockerfiles.
- [x] **CA-6 (Runbook, Slices 12–16 y verificación integral):** `docs/runbook-produccion.md`, `docs/slices/12..14-*.md`, `docs/architecture.md` actualizado (15 Mobile, 16 CPE), verificaciones completas en verde.

## 5. Plan de slices ejecutables

- [x] **Slice 1 — Hardening HTTP, `X-Request-Id`, probes `/health/live` & `/health/ready` y reportes seguros** _(CA-1)_
- [x] **Slice 2 — Error boundaries Next.js en lenguaje MYPE** _(CA-2)_
- [x] **Slice 3 — Unit tests (`auth`/`contract`), contenedor PG18 compartido y race tests `Promise.all`** _(CA-3)_
- [x] **Slice 4 — CI real en GitHub Actions y Playwright productivo** _(CA-4)_
- [x] **Slice 5 — Infraestructura productiva y Dockerfiles** _(CA-5)_
- [x] **Slice 6 — Runbook productivo, Slices 12–16, verificación integral y cierre** _(CA-6)_
