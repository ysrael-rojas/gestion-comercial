# Reglas de trabajo del proyecto (`gestion-comercial`)

Este repositorio sigue el **Contrato Universal de Desarrollo de Software (`skill-workflow`)**.

## Perfil del Proyecto (Capa B)

- **Versión del contrato inicializada:** `1.1.0`
- **Stack / Monorepo:** Node.js `24` (`.nvmrc`), `pnpm@12.23.0`, Turborepo, Biome, TypeScript, Drizzle ORM (`packages/db/`), PostgreSQL 18 con RLS (`NOBYPASSRLS` en rol de aplicación `app_user`).
- **Rama de producción:** `main` (prohibido desarrollar o commitear directo aquí).
- **Rama de desarrollo:** `dev` (todo cambio parte y vive aquí; emergencias vía `hotfix/*`).
- **Registro de micro-cambios:** `docs/registro-cambios.md` (y Engram si aplica).
- **Entorno y BD `dev`:** PostgreSQL 18 local vía Docker Compose (`infra/compose.yaml`, puerto `55432`, volumen `gc_pgdata`) + Mailpit (`1025`/`8025`). Variables locales en `.env` (plantilla `.env.example`, nunca versionar `.env`). Roles separados: `DATABASE_URL` (`app_user`, `NOBYPASSRLS`) para runtime y `DATABASE_ADMIN_URL` (`postgres`) solo para migraciones/seed (`packages/db/drizzle.config.ts`). Las pruebas de integración usan Testcontainers con PostgreSQL 18.
- **Entorno y BD `prod`:** PostgreSQL 18 aislado (instancia y volumen independientes; referencia de verificación local en `infra/compose.prod.yaml` con volumen `gc_prod_pgdata` y plantilla `.env.prod.example`). Secretos reales únicamente en el gestor seguro de producción. En producción solo se aplican migraciones versionadas (`packages/db/drizzle/` vía `pnpm db:migrate`) tras respaldo previo (`pg_dump` / snapshot).
- **Salvaguarda de seed:** `pnpm db:seed` (`packages/db/src/seed.ts`) carga organizaciones y usuarios de prueba **exclusivamente para `dev` / pruebas locales**. Prohibido ejecutarlo contra producción; `assertNotProductionEnvironment` aborta automáticamente si `NODE_ENV`, `APP_ENV` o `ENVIRONMENT` es `production`/`prod`.

## Comandos de verificación obligatorios

- Lint: `pnpm lint`
- Typecheck: `pnpm typecheck`
- Tests: `pnpm test`
- Build: `pnpm build`

## Comandos de BD y contrato (referencia)

- Generar migración Drizzle: `pnpm db:generate`
- Aplicar migraciones versionadas: `pnpm db:migrate`
- Seed local (solo `dev`, nunca en `prod`): `pnpm db:seed`
- Exportar OpenAPI: `pnpm openapi:export`

## Reglas operativas resumidas

1. Comprobar Git, remoto en GitHub y rama activa (`dev`, nunca `main`) antes de editar.
2. **Micro-cambio** (1–2 archivos, copy/estilo/typo/docs o test aislado sin tocar BD, contratos, dependencias, CI/CD, permisos ni lógica crítica): implementar en `dev`, verificar y anotar en `docs/registro-cambios.md`.
3. **Cambio significativo** (cualquier otro caso o duda): investigar en solo lectura, hacer todas las preguntas necesarias, presentar plan y **esperar confirmación explícita** antes de tocar código.
4. Persistencia y secretos: nunca correr seeds ni resets destructivos contra `prod`, ni versionar `.env` con credenciales reales.

## Referencia local del contrato

- Reglas completas (Capa A): `.agents/rules/contract.md`
