# Slice 06 — Cerrar caja (sesiones y arqueo por denominaciones)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador o cajero puede abrir la caja del día (o continuar con la ya abierta), contar billetes y monedas por denominación sin sumar a mano, ver cuánto debería haber en caja, resolver cualquier sobrante o faltante con motivo y cerrar la caja de forma atómica.

## Demo

1. **Abrir caja:** abrir sesión en «Caja principal» con monto de apertura (`S/ 200.00`). Intentar abrir otra vez y comprobar que la UI ofrece **`Continuar con la caja abierta`** en lugar de mostrar error.
2. **Cobrar y cerrar sin diferencia:** registrar cobros en efectivo (Slice 5) y abrir **Cerrar caja**; ingresar cantidades por denominación (ej. `200×2`, `100×8`, etc.) hasta igualar «La caja debería tener» (`✓ Coincide`) y pulsar `[Cerrar caja]`.
3. **Cerrar con diferencia:** en una segunda sesión, contar `S/ 20.00` menos y verificar el aviso **`⚠ Faltan S/ 20.00`** (con ícono y texto, nunca solo color) y las opciones «Dejar la diferencia y revisar después» o «Registrarla como faltante» con motivo y aprobación de Administrador.
4. Verificar que en **Movimientos** aparecen los registros de apertura/cierre/ajuste sin alterar movimientos previos, en móvil (`390×844`) y escritorio (`1280×800`).

## Depende de

Slice 05 terminada, con su demo funcionando.

## Alcance permitido

- `packages/domain/`: `src/cash/denominations.ts` (denominaciones PEN y suma exacta en `Decimal` de billetes y monedas), tests Vitest
- `packages/db/`: `src/schema/cash-sessions.ts`, `src/schema/cash-adjustments.ts`, FK en `ledger_entries` (`source_cash_session_id` y `source_adjustment_id`), migración SQL con índice único parcial + RLS
- `packages/auth/`: permisos CASL (Cajero abre/cierra su caja; Administrador aprueba ajustes por diferencia; Vendedor sin acceso)
- `packages/contract/`: schemas Zod de apertura, estado actual y cierre con `denomination_counts` y ajuste opcional
- `packages/copy/`: textos conversacionales de caja («La caja debería tener», «Conté», «Faltan S/ ...», «Sobran S/ ...») en español de Perú
- `apps/api/`: módulo `cash-sessions` (cierre transaccional único con `Idempotency-Key`) + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/caja` (abrir/continuar/cerrar con calculadora de billetes y monedas e historial de cierres)

## Fuera de alcance

- Múltiples cajas simultáneas en UI con selector global (el esquema ya usa índice único parcial por `account_id`, pero la UI trabaja con la caja del local único).
- Reporte PDF de «Caja de hoy» (Slice 10).
- Resumen del día consolidado (Slice 8).

## Modelo de datos

```sql
CREATE TYPE cash_session_status AS ENUM ('open', 'closed');

CREATE TABLE cash_sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  account_id          uuid NOT NULL REFERENCES accounts(id),
  status              cash_session_status NOT NULL DEFAULT 'open',
  opened_at           timestamptz NOT NULL,
  opened_by           uuid NOT NULL,
  opening_amount      numeric(16,2) NOT NULL,
  closed_at           timestamptz NULL,
  closed_by           uuid null,
  expected_amount     numeric(16,2) NULL,
  counted_amount      numeric(16,2) NULL,
  difference_amount   numeric(16,2) NULL,
  denomination_counts jsonb NULL,
  closing_note        text NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NULL
);

CREATE UNIQUE INDEX cash_sessions_one_open_per_account_unique
  ON cash_sessions (organization_id, account_id)
  WHERE status = 'open';

CREATE TABLE cash_adjustments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  cash_session_id uuid NOT NULL REFERENCES cash_sessions(id),
  direction       ledger_direction NOT NULL,
  amount          numeric(16,2) NOT NULL,
  reason          text NOT NULL,
  approved_by     uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL,

  CONSTRAINT cash_adjustments_amount_positive_check CHECK (amount > 0)
);
```

- Agregar FK `ledger_entries.source_cash_session_id REFERENCES cash_sessions(id)` y `ledger_entries.source_adjustment_id REFERENCES cash_adjustments(id)`.
- Activar y forzar RLS en `cash_sessions` y `cash_adjustments` por `organization_id`.

## Endpoints

| Método | Ruta                              | Detalle                                                                                                                                                                                                                                                                                                                                                                | Rol CASL                               |
| ------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `GET`  | `/api/v1/cash-sessions/current`   | Devuelve la caja abierta con desglose en vivo (`opening`, cobros en efectivo, salidas y `expected_amount` derivado del ledger) o `null`                                                                                                                                                                                                                                | Admin, Cajero                          |
| `GET`  | `/api/v1/cash-sessions`           | Histórico de cierres paginado por cursor                                                                                                                                                                                                                                                                                                                               | Admin, Cajero, Contador                |
| `POST` | `/api/v1/cash-sessions/open`      | Abre sesión para `account_id` (`Idempotency-Key`); si ya hay una abierta, retorna `409` RFC 9457 con referencia a la sesión abierta                                                                                                                                                                                                                                    | Admin, Cajero                          |
| `POST` | `/api/v1/cash-sessions/:id/close` | **Cierre transaccional único** (`Idempotency-Key`): bloquea fila, calcula `expected_amount` desde `ledger_entries`, suma `denomination_counts` en `Decimal`, calcula `difference_amount = counted - expected`, crea `cash_adjustments` si el usuario decide registrar sobrante/faltante (validando permiso de aprobador) y emite los `ledger_entries` correspondientes | Admin, Cajero (sin ajuste no aprobado) |

## Pasos

1. Implementar cálculo de denominaciones PEN (`200, 100, 50, 20, 10` billetes; `5, 2, 1, 0.50, 0.20, 0.10` monedas) en `packages/domain` usando `Money`/`Decimal` + tests unitarios.
2. Agregar `cash_sessions` (con índice único parcial `WHERE status = 'open'`), `cash_adjustments`, FKs en `ledger_entries` y políticas RLS en `packages/db`.
3. Extender CASL en `packages/auth` (Cajero no puede aprobar ajuste de diferencia sin Administrador).
4. Implementar servicio transaccional de apertura y cierre único en `apps/api` y contratos en `packages/contract`; regenerar `spec.json` y `packages/api-client`.
5. Agregar vocabulario conversacional en `packages/copy` (prohibir «arqueo» si no se acordó usar ese término; preferir lenguaje llano «contar la plata», «La caja debería tener», «Conté», «Faltan»/«Sobran»).
6. Construir `/caja` en `apps/web`:
   - Si hay sesión abierta, acción principal `Continuar con la caja abierta` → vista de conteo por denominaciones con cálculo en vivo y comunicación multimodal de diferencias (texto + ícono + contraste ≥ 4.5:1).
7. Tests: Testcontainers (solo 1 caja abierta por cuenta por índice único parcial, cierre transaccional único, ajuste + ledger, permiso CASL de aprobador, RLS 2 orgs) y E2E Playwright móvil/escritorio.
8. Build Docker producción local y demo.

## Criterios de aceptación

- Imposible abrir dos `cash_sessions` simultáneas con `status = 'open'` para la misma cuenta.
- El conteo físico calcula `counted_amount` en el servidor desde `denomination_counts` con `Decimal`, nunca confiando en un total enviado por el cliente.
- Las diferencias se comunican siempre con texto + ícono (nunca solo color rojo/verde).
- Un Cajero no puede registrar un `cash_adjustment` aprobado por sí mismo si no tiene rol Administrador.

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

- Tests unitarios, Testcontainers y Playwright móvil/escritorio en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + `spec.json` commiteado.
- Demo verificada + commit propio de Slice 06.
