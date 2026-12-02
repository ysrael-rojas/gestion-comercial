# Slice 00 — Esqueleto caminante

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El usuario puede abrir la aplicación web, iniciar sesión con su correo y contraseña, y ver su nombre, organización y perfil en una página protegida que atraviesa todas las capas reales del sistema.

## Demo

1. Levantar `infra/compose.yaml` (`postgres:18` y `mailpit`) y ejecutar migraciones + seed mínimo de desarrollo (2 organizaciones de prueba y usuarios).
2. Ejecutar `pnpm turbo build` verificando que el grafo `contract#build → api#build → api#openapi:export → api-client#generate → web#build` produce `spec.json` y el cliente tipado sin errores.
3. Abrir la web en escritorio (`1280×800`) y en viewport móvil (`390×844`):
   - Entrar a `/login`, iniciar sesión con Better Auth (cookie de sesión vía rewrite `/api/*` de Next.js).
   - Confirmar redirección a la página protegida donde se muestran nombre, organización y rol devueltos por `GET /api/v1/me`.
   - Confirmar que `/api/v1/health` responde `200 OK` verificando conexión a PostgreSQL 18.
   - Confirmar que un request con `Authorization: Bearer <token>` (header `set-auth-token` del login) autentica `GET /api/v1/me` (camino mobile-ready).
4. Levantar `infra/compose.prod.yaml` localmente y verificar que API y Web arrancan en build de producción.

## Depende de

Etapa 0 completada (repositorio Git y `docs/architecture.md` presentes).

## Alcance permitido

- Raíz del monorepo: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `.env.example`
- `infra/`: `compose.yaml`, `compose.prod.yaml`, `scripts/`
- `packages/domain/`: `package.json`, `tsconfig.json`, `src/money.ts`, `src/business-date.ts`, `src/index.ts`, `tests/`
- `packages/db/`: `package.json`, `tsconfig.json`, `drizzle.config.ts`, `src/schema/auth.ts` (generado por CLI de Better Auth), `src/schema/organizations.ts`, `src/rls.ts`, `src/client.ts`, `src/seed.ts`, `drizzle/` (migraciones)
- `packages/auth/`: `package.json`, `tsconfig.json`, `src/abilities.ts`, `src/roles.ts`, `src/guards.ts`, `src/index.ts`
- `packages/contract/`: `package.json`, `tsconfig.json`, `src/common.ts`, `src/health.ts`, `src/me.ts`, `src/index.ts`
- `packages/copy/`: `package.json`, `tsconfig.json`, `src/glossary.ts`, `src/forbidden-terms.ts`, `src/index.ts`, `tests/`
- `packages/api-client/`: `package.json`, `tsconfig.json`, `openapi-ts.config.ts`, `src/generated/`
- `packages/ui-web/`: `package.json`, `tsconfig.json`, componentes base `shadcn/ui`
- `apps/api/`: `package.json`, `tsconfig.json`, `Dockerfile`, `spec.json`, `src/main.ts`, `src/app.module.ts`, `src/common/pipes/zod-validation.pipe.ts`, `src/common/filters/problem-details.filter.ts`, `src/auth/better-auth.config.ts`, `src/health/`, `src/me/`, `src/openapi/export.ts`, `tests/`
- `apps/web/`: `package.json`, `tsconfig.json`, `Dockerfile`, `next.config.ts`, `public/manifest.webmanifest`, `src/app/`, `src/lib/`, `tests/e2e/`

## Fuera de alcance

- Tablas de negocio (`voucher_series`, `accounts`, `ledger_entries`, `counterparties`, `sales`, `purchases`, `payments`, `cash_sessions`).
- Asistente de primera vez completo o pantallas de configuración (solo existe la página protegida mínima de demostración).
- App móvil (`apps/mobile`) y paquetes móviles (`packages/ui-mobile`).
- Emisión SUNAT, reportes, `pg-boss`.
- Usar `typescript` 7.x, `drizzle-orm` 1.0 RC, `nestjs-zod` o `@anatine/zod-nestjs`.

## Modelo de datos

### Tablas de Better Auth (generadas por CLI, no editadas a mano)

Generadas mediante `npx auth@latest generate --adapter drizzle --dialect postgresql`:

- `user`, `session`, `account`, `verification`
- Plugin `organization`: `organization`, `member`, `invitation`

### Tabla de negocio `organizations`

```sql
CREATE TYPE tax_regime AS ENUM ('nrus', 'rer', 'mype_tributario', 'general');
CREATE TYPE voucher_type AS ENUM ('01', '03', '07', '08', '12');

CREATE TABLE organizations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_organization_id  uuid NOT NULL UNIQUE,
  legal_name            text NOT NULL,
  trade_name            text NULL,
  ruc                   varchar(11) NOT NULL UNIQUE,
  tax_regime            tax_regime NOT NULL DEFAULT 'mype_tributario',
  establishment_code    char(4) NOT NULL DEFAULT '0000',
  economic_activity     text NULL,
  address               text NULL,
  phone                 text NULL,
  email                 text NULL,
  logo_url              text NULL,
  default_voucher_type  voucher_type NOT NULL DEFAULT '03',
  is_setup_complete     boolean NOT NULL DEFAULT false,
  is_active             boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid NOT NULL,
  updated_at            timestamptz NULL,
  updated_by            uuid NULL,

  CONSTRAINT organizations_ruc_format_check
    CHECK (ruc ~ '^(10|15|16|17|20)[0-9]{9}$')
);
```

### Política RLS obligatoria desde Slice 0

```sql
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;

CREATE POLICY organizations_org_isolation ON organizations
  USING (id = current_setting('app.organization_id', true)::uuid);
```
Helper transaccional en `packages/db`: toda operación de negocio ejecuta `SELECT set_config('app.organization_id', $1, true)` (`SET LOCAL app.organization_id`) al iniciar la transacción.

## Endpoints

| Método | Ruta             | Request / Query                                             | Response                                                          | Auth / Rol CASL               | Errores RFC 9457                        |
| ------ | ---------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------- | --------------------------------------- |
| `*`    | `/api/auth/*`    | Manejado por Better Auth (`sign-in`, `sign-out`, `session`) | Cookie + header `set-auth-token` (plugin `bearer`)                | Público / sesión              | JSON estándar Better Auth               |
| `GET`  | `/api/v1/health` | —                                                           | `{ status: "ok", db: "up", timestamp }`                           | Público                       | `503` `application/problem+json`        |
| `GET`  | `/api/v1/me`     | —                                                           | `{ userId, name, email, organizationId, organizationName, role }` | Autenticado (cookie o Bearer) | `401`, `403` `application/problem+json` |
| `GET`  | `/api/docs`      | —                                                           | Swagger UI servido con `swagger-ui-express` (dev)                 | Público en dev                | —                                       |

## Pasos

1. **Re-verificar versiones npm** (`npm view <pkg> version`) respetando `typescript@6.0.3`, `node@24` (`@types/node@24.x`), `pnpm@12.x`, `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`, `zod@4.6.7`, `zod-openapi@6.0.3`, `@hey-api/openapi-ts@0.99.0` (exacto), `@thallesp/nestjs-better-auth@2.8.0`.
2. **Monorepo y tooling:** crear `pnpm-workspace.yaml`, `turbo.json` (pipeline `contract#build → api#build → api#openapi:export → api-client#generate → web#build`), `tsconfig.base.json`, `biome.json`.
3. **`packages/domain`:** implementar tipo opaco `Money` sobre `decimal.js` (`ROUND_HALF_UP` / `ROUND_HALF_EVEN` explícitos, prohibir aritmética `number`) y `businessDate(occurredAt?: Date)` en `America/Lima` + tests Vitest.
4. **`infra/compose.yaml`:** levantar `postgres:18` y `mailpit` con credenciales en `.env` (no commiteado) y `.env.example`.
5. **`packages/db`:** configurar Drizzle, generar esquema de Better Auth con `npx auth@latest generate --adapter drizzle --dialect postgresql`, definir `organizations`, crear primera migración SQL con RLS activada y forzada, e implementar helper `withOrganization(orgId, fn)`.
6. **`packages/auth`:** definir los 4 roles (`admin`, `cashier`, `seller`, `accountant`) en CASL y guards/decoradores reutilizables para NestJS.
7. **`packages/contract` y `apps/api`:**
   - Configurar NestJS 12 con `NestFactory.create(AppModule, { bodyParser: false })`.
   - Configurar Better Auth (`organization` + `bearer` + `trustedOrigins` + `@thallesp/nestjs-better-auth@2.8.0`), reactivando `express.json()` solo fuera de `/api/auth`.
   - Configurar `setGlobalPrefix('api/v1', { exclude: ['api/auth/(.*)'] })`.
   - Implementar `ZodValidationPipe` (~20 líneas), filtro global RFC 9457 (`application/problem+json`, nunca HTML), logger `pino-http`, endpoints `/api/v1/health` y `/api/v1/me`, y script `openapi:export` con `zod-openapi` generando `apps/api/spec.json`.
8. **`packages/api-client`:** configurar `@hey-api/openapi-ts@0.99.0` consumiendo `apps/api/spec.json` y verificar regeneración por Turbo.
9. **`packages/copy`, `packages/ui-web` y `apps/web`:**
   - Crear diccionario inicial en español de Perú y test unitario de lista negra contra jerga contable prohibida.
   - Inicializar Next.js 16 + Tailwind 4 + `shadcn/ui` + TanStack Query + rewrite `/api/:path*` → API + `manifest.webmanifest` PWA.
   - Construir `/login` y página protegida `/` consumiendo `@gestion-comercial/api-client`.
10. **Tests y producción local:**
    - Test Testcontainers con **2 organizaciones y 2 usuarios** verificando que usuario A no puede leer datos de organización B (RLS).
    - Test Playwright en viewport móvil (`390×844`) y escritorio (`1280×800`) cubriendo login y página protegida.
    - Crear `apps/api/Dockerfile`, `apps/web/Dockerfile` e `infra/compose.prod.yaml`, construir y arrancar en modo producción local.

## Criterios de aceptación

- `turbo build` ejecuta automáticamente `contract → api → openapi:export → api-client#generate → web`.
- Un intento de consultar `organizations` de otra empresa sin o con distinto `app.organization_id` retorna 0 filas en PostgreSQL 18 (probado en Testcontainers).
- Errores del API devuelven `Content-Type: application/problem+json` (RFC 9457), nunca HTML.
- El login funciona por cookie desde Next.js y por `Authorization: Bearer <token>` contra `/api/v1/me`.
- Los textos visibles provienen de `packages/copy` en español de Perú y pasan el test de términos prohibidos.
- La pantalla de login y página protegida se operan sin scroll horizontal en `390×844` y con teclado en `1280×800`, con botones ≥ 44×44 px y contraste ≥ 4.5:1.

## Comandos de verificación

```bash
pnpm biome check .
pnpm turbo typecheck
pnpm --filter @gestion-comercial/domain test
pnpm --filter @gestion-comercial/copy test
pnpm --filter @gestion-comercial/api test:integration
pnpm turbo build
pnpm --filter @gestion-comercial/web test:e2e
docker compose -f infra/compose.prod.yaml build
```

## Definición de terminado

- Todos los tests unitarios, de integración (Testcontainers con 2 orgs) y E2E Playwright (móvil + escritorio) en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker de producción local en verde.
- `apps/api/spec.json` y migraciones Drizzle commiteados.
- Demo ejecutable verificada con captura de navegador y salida real de comandos.
- Commit propio de la Slice 00 en `main`.
