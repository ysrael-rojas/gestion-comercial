# Slice 08 — Resumen del día (pantalla principal del Administrador)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador entra al sistema y ve en una sola pantalla su «Resumen del día» con 5 cifras accionables (con su hora de corte visible) y la lista plana de movimientos recientes con nombres de persona, mientras que el vendedor sigue yendo directo a su pantalla de `Cobrar`.

## Demo

1. Iniciar sesión como **Administrador**:
   - Redirección automática a `/resumen` («Resumen del día»).
   - Verificar exactamente las 5 tarjetas accionables:
     1. **Caja** (`S/ ...` · «desde la apertura a las HH:MM» → enlace directo a `Cerrar caja`).
     2. **Bancos** (`S/ ...` total, desglosado por cuenta y Yape/Plin → `Ver movimientos`).
     3. **Me deben** (`S/ ...` · «N cobros pendientes, M vencidos» → ver lista).
     4. **Debo** (`S/ ...` · «N pagos pendientes, K vencen mañana» → ver lista).
     5. **Ventas de hoy** (`S/ ...` · «N ventas» → ver detalle).
   - Ver la sección **Resumen de movimientos** con filas humanas: hora (`America/Lima`), nombre de la persona, acción («cobró» / «salió»), monto alineado a la derecha, medio y referencia legible (cero UUIDs).
2. Iniciar sesión como **Vendedor** → confirmar que aterriza en su pantalla de 3 elementos (`Cobrar`, `Hoy cobré`, `Mis ventas de hoy`) y **no** ve bancos ni el Resumen del día.
3. Iniciar sesión como **Contador** → ve el Resumen del día en modo solo lectura.
4. Verificar en móvil (`390×844`) y escritorio (`1280×800`) con contraste ≥ 4.5:1 incluso en metadatos de hora.

## Depende de

Slice 05 y Slice 06 terminadas (y datos de Slice 07 si ya existen compras/pagos), con sus demos funcionando.

## Alcance permitido

- `packages/auth/`: verificación CASL de visibilidad de pantalla inicial y bancos por rol
- `packages/contract/`: schemas Zod para `GET /api/v1/dashboard/today` y `GET /api/v1/dashboard/movements`
- `packages/copy/`: textos exactos de las 5 tarjetas, estados «Sin registros» vs `S/ 0.00`, y formato del feed de movimientos
- `apps/api/`: módulo `dashboard` (agregación en servidor usando `business_date` en `America/Lima`, derivada de `ledger_entries`, `cash_sessions`, `payment_obligations`, `sales`, `purchases`) + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: página `/resumen`, componente de enrutamiento post-login por rol (`admin`/`accountant` → `/resumen`, `seller` → `/`)

## Fuera de alcance

- Gráficos, mosaicos decorativos o KPIs que no conduzcan a una acción.
- Selector multi-local o multi-caja en el Resumen del día (es una caja, un local).
- Tablas nuevas de base de datos o vistas materializadas (se consultan las tablas existentes dentro de `withOrganization`).

## Modelo de datos

No crea tablas nuevas. Reutiliza con RLS activa:

- `accounts` y `ledger_entries` (Slice 02)
- `cash_sessions` (Slice 06)
- `sales` (Slice 04)
- `purchases` (Slice 07)
- `payment_obligations` y `payments` (Slice 05)
- `user` de Better Auth para resolver el nombre de quien ejecutó el movimiento.

## Endpoints

| Método | Ruta                          | Detalle                                                                                                                                                                                                                                                      | Rol CASL        |
| ------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| `GET`  | `/api/v1/dashboard/today`     | Retorna `asOf` (`timestamptz`), `cash` (monto, `openedAt`, `sessionId`), `banks` (total + desglose por cuenta), `receivables` (total, `pendingCount`, `overdueCount`), `payables` (total, `pendingCount`, `dueTomorrowCount`), `salesToday` (total, `count`) | Admin, Contador |
| `GET`  | `/api/v1/dashboard/movements` | Lista plana paginada por cursor con `occurredAt`, `actorName`, `direction`, `amount`, `currency`, `methodLabel`, `summary` (sin UUIDs visibles)                                                                                                              | Admin, Contador |

## Pasos

1. Definir contratos en `packages/contract` distinguiendo explícitamente `null` («Sin registros» / sin caja abierta) de `0.00` (`S/ 0.00`).
2. Implementar consultas agregadas en `apps/api` dentro de `withOrganization`:
   - `overdueCount` derivado dinámicamente con `due_date < business_date_lima` (nunca guardado como columna).
   - Incluir siempre `asOf` con la hora del servidor en `America/Lima`.
   - Regenerar `spec.json` y `packages/api-client`.
3. Agregar textos en `packages/copy` cumpliendo la regla de cero jerga contable.
4. Construir `/resumen` en `apps/web`:
   - Exactamente 5 tarjetas accionables agrupadas por cercanía (sin tarjetitas anidadas innecesarias), cifras alineadas a la derecha, contraste alto en fechas/horas de corte y botones ≥ 44×44 px.
   - Feed «Resumen de movimientos» con nombre de persona y descripción humana.
   - Redirección por rol tras iniciar sesión.
5. Tests: Testcontainers (cálculo exacto de las 5 tarjetas + corte de día `America/Lima` + bloqueo 403 a Vendedor + RLS 2 orgs) y Playwright móvil/escritorio por perfil.
6. Build Docker producción local y demo.

## Criterios de aceptación

- El Resumen del día muestra exactamente las 5 tarjetas accionables definidas en `docs/architecture.md` y cada una enlaza a su acción directa.
- Toda cifra financiera muestra su hora de corte (`asOf`) o apertura.
- En el feed de movimientos nunca se renderiza un UUID ni un código numérico SUNAT sin traducir.
- Un Vendedor que navega manualmente a `/resumen` recibe bloqueo por permisos.

## Comandos de verificación

```bash
pnpm biome check .
pnpm turbo typecheck
pnpm --filter @gestion-comercial/copy test
pnpm --filter @gestion-comercial/api test:integration
pnpm turbo build
pnpm --filter @gestion-comercial/web test:e2e
docker compose -f infra/compose.prod.yaml build
```

## Definición de terminado

- Tests unitarios, Testcontainers y Playwright móvil/escritorio en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + `spec.json` commiteado.
- Demo verificada + commit propio de Slice 08.
