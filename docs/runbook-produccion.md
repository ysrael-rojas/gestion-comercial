# Runbook de Producción — `gestion-comercial`

> **Ámbito:** operación de la Fase Web (API NestJS + Web Next.js + PostgreSQL 18 con RLS y `pg-boss`).  
> **Regla de oro:** nunca ejecutes `pnpm db:seed`, resets destructivos ni `DROP SCHEMA` contra producción.

---

## 1. Requisitos previos y variables obligatorias

Copiar `.env.prod.example` al gestor de secretos (o `.env.prod` fuera de Git) y definir **todas** las variables marcadas como obligatorias en `infra/compose.prod.yaml`:

- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
- `APP_DB_USER`, `APP_DB_PASSWORD` (rol `NOBYPASSRLS` para runtime)
- `DATABASE_URL` (usa `app_user` con `NOBYPASSRLS`) y `DATABASE_ADMIN_URL` (exclusiva para migraciones)
- `BETTER_AUTH_SECRET` (mínimo 32 caracteres aleatorios; la API aborta si falta en producción)
- `BETTER_AUTH_URL` y `WEB_URL` (`https://...`)
- `TRUST_PROXY` (`1` detrás de un reverse proxy/load balancer TLS)
- `REPORTS_ARTIFACT_DIR` (directorio privado `0o700` para artefactos PDF/Excel temporales)
- `RATE_LIMIT_TTL_MS`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_TTL_MS`, `AUTH_RATE_LIMIT_MAX`, `EXPORT_RATE_LIMIT_MAX`

> `infra/compose.prod.yaml` usa `${VAR:?required}`: cualquier variable crítica ausente bloquea el arranque de forma intencional.

## 2. Despliegue seguro y migraciones pre-arranque

1. Verificar CI en verde en `main` (`verify`, `integration`, `e2e`).
2. **Backup obligatorio** antes de migrar (Sección 3).
3. Aplicar migraciones versionadas **antes** de subir la nueva versión de API/Web:

   ```bash
   NODE_ENV=production DATABASE_ADMIN_URL="$DATABASE_ADMIN_URL" pnpm db:migrate
   ```
4. Construir y levantar servicios:

   ```bash
   docker compose --env-file .env.prod -f infra/compose.prod.yaml up -d --build
   ```
5. Comprobar salud:
   - `GET /api/v1/health/live` → `200 { status: "ok" }`
   - `GET /api/v1/health/ready` → `200 { status: "ok", db: "up", jobs: "up" }`
   - `GET /api/v1/health` → `200 { status: "ok", db: "up" }`

## 3. Backup y prueba de restore (`pg_dump` / `pg_restore`)

### Respaldo lógico diario

```bash
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
pg_dump --format=custom --no-owner --no-privileges \
  "$DATABASE_ADMIN_URL" > "backup-gestion-comercial-${STAMP}.dump"
```

### Prueba periódica de restauración (en base temporal aislada, nunca sobre `prod`)

```bash
createdb -U postgres gestion_comercial_restore_check
pg_restore --no-owner --no-privileges --exit-on-error \
  -d gestion_comercial_restore_check "backup-gestion-comercial-${STAMP}.dump"
psql -d gestion_comercial_restore_check -c "SELECT count(*) FROM organizations;"
dropdb -U postgres gestion_comercial_restore_check
```

Guardar los respaldos cifrados fuera del host de base de datos con retención mínima de 30 días.

## 4. Observabilidad y diagnóstico sin SDK externo

- **Logs estructurados (Pino):** cada respuesta incluye el encabezado `X-Request-Id` (eco validado del cliente o UUID generado). Todos los logs redactan `authorization`, `cookie` y `set-cookie`.
- **Diagnóstico de un incidente:**
  1. Pedir al usuario el código de referencia mostrado en pantalla (`digest` en error boundary) o el `X-Request-Id` de la petición.
  2. Filtrar logs de `api` por `"req":{"id":"<request-id>"}` o por `status >= 500`.
  3. Verificar `GET /api/v1/health/ready` para confirmar conectividad PostgreSQL y estado de la cola `pg-boss`.
- **Rate limiting:** respuestas `429` siguen formato RFC 9457 (`application/problem+json`) con `type: "about:blank"` y cabecera `Retry-After` en login (`/api/auth/sign-in*`).

## 5. Rotación de secretos

- **`BETTER_AUTH_SECRET`:** generar un nuevo valor (`openssl rand -base64 48`), actualizar en el gestor de secretos y reiniciar `api`. Nota: invalida sesiones activas (los usuarios deberán volver a iniciar sesión).
- **`APP_DB_PASSWORD`:** actualizar primero la contraseña del rol `app_user` (`ALTER ROLE app_user WITH PASSWORD '...'`), luego actualizar `APP_DB_PASSWORD`/`DATABASE_URL` y reiniciar `api`.
- **`POSTGRES_PASSWORD`:** rotar en la instancia gestionada/contenedor y actualizar `DATABASE_ADMIN_URL`.

## 6. Rollback seguro

1. Si la nueva versión de `api`/`web` falla los probes `/health/ready`:
   - Revertir a la imagen/tag anterior y reiniciar ambos servicios.
2. Si una migración causó corrupción o incompatibilidad:
   - Detener tráfico a `api`/`web`.
   - Restaurar el backup `pg_dump` previo al despliegue en una instancia/base limpia, verificar integridad y conmutar la conexión.
   - **Prohibido** intentar revertir esquema con `DROP` manuales en caliente.
3. Registrar el incidente y abrir un `hotfix/*` desde `main` con back-merge obligatorio a `dev`.

## 7. Checklist de promoción (`dev` → `main`)

- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` y `pnpm check:openapi` en verde.
- [ ] `pnpm test:integration` (16/16 suites PG18) y E2E Playwright en verde en CI.
- [ ] Backup reciente verificado (`pg_dump` + conteo de tablas).
- [ ] Confirmación explícita del responsable para liberar a producción.
- [ ] PR/merge de `dev` hacia `main` (sin `force-push`).
- [ ] `pnpm db:migrate` ejecutado en producción (nunca `db:seed`).
- [ ] Probes `/api/v1/health/live` y `/api/v1/health/ready` respondiendo `200`.
