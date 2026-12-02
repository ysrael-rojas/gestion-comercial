# Slice 02 — Cuentas y movimientos (Caja, bancos y ledger append-only)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador puede crear su caja física y sus cuentas bancarias o billeteras (Yape / Plin) con su CCI, registrar ingresos o egresos manuales y consultar el saldo actual derivado junto a la lista plana de movimientos con hora de corte y nombre de persona.

## Demo

1. Entrar a **Configuración → Cajas y bancos**:
   - Crear «Caja principal» (`cash_box`, PEN, saldo inicial `S/ 200.00`).
   - Crear cuenta bancaria BCP con su CCI de 20 dígitos y una billetera «Yape».
2. Entrar a **Movimientos**:
   - Registrar un egreso directo de `S/ 50.00` en «Caja principal» (ej. «Compra de agua») con `Idempotency-Key`.
   - Reenviar la misma petición con igual `Idempotency-Key` y comprobar que no se duplica el movimiento.
   - Ver el saldo actualizado de la caja (`S/ 150.00`) con su hora de corte visible (`actualizado HH:MM`), los importes alineados a la derecha y el nombre de la persona que registró el movimiento.
3. Verificar en viewport móvil (`390×844`) y escritorio (`1280×800`), comprobando que en móvil las filas se apilan manteniendo importe y estado visibles.

## Depende de

Slice 00 terminada, con su demo funcionando.

## Alcance permitido

- `packages/domain/`: utilidades de validación de CCI (20 dígitos) si aplica y helpers de `Money` para agregación segura
- `packages/db/`: `src/schema/accounts.ts`, `src/schema/ledger-entries.ts`, migración SQL con `uuidv7()`, `CHECK` y RLS
- `packages/auth/`: permisos CASL para `accounts` y `ledger_entries`
- `packages/contract/`: schemas Zod para cuentas, saldo derivado, movimientos directos y paginación por cursor
- `packages/copy/`: textos de «Cajas y bancos», «Movimientos» y componente Paso 2 del asistente en español de Perú
- `apps/api/`: módulos `accounts` y `ledger` (saldo derivado por `SUM`, cálculo de `business_date` en `America/Lima` en servidor, idempotencia) + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/configuracion/cuentas`, `/movimientos`, y componente reutilizable `CashBoxSetupStep` (aportado para el Paso 2 del asistente de Slice 11)

## Fuera de alcance

- Sesiones de apertura/cierre de caja y conteo por denominaciones (`cash_sessions`, `cash_adjustments`, Slice 6).
- Pagos asociados a ventas o compras (`payments`, `payment_obligations`, Slice 5 y 7).
- Tabla cache `account_balances` (decisión diferida hasta medir lentitud real).

## Modelo de datos

```sql
CREATE TYPE account_kind AS ENUM ('cash_box', 'bank', 'wallet', 'card');
CREATE TYPE ledger_direction AS ENUM ('in', 'out');
CREATE TYPE ledger_source_type AS ENUM ('payment', 'cash_session', 'adjustment', 'manual');

CREATE TABLE accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  kind            account_kind NOT NULL,
  name            text NOT NULL,
  bank_name       text NULL,
  account_number  text NULL,
  cci             varchar(20) NULL,
  currency        char(3) NOT NULL DEFAULT 'PEN',
  opening_balance numeric(16,2) NOT NULL DEFAULT 0,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL,

  CONSTRAINT accounts_org_name_unique UNIQUE (organization_id, name),
  CONSTRAINT accounts_cci_format_check CHECK (cci IS NULL OR cci ~ '^[0-9]{20}$')
);

CREATE INDEX accounts_org_idx ON accounts (organization_id);

-- Append-only: sin updated_at ni updated_by
CREATE TABLE ledger_entries (
  id                     uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id        uuid NOT NULL REFERENCES organizations(id),
  account_id             uuid NOT NULL REFERENCES accounts(id),
  direction              ledger_direction NOT NULL,
  amount                 numeric(16,2) NOT NULL,
  currency               char(3) NOT NULL,
  occurred_at            timestamptz NOT NULL,
  business_date          date NOT NULL,
  source_type            ledger_source_type NOT NULL,
  source_payment_id      uuid NULL,
  source_cash_session_id uuid NULL,
  source_adjustment_id   uuid NULL,
  idempotency_key        text NOT NULL,
  note                   text NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  created_by             uuid NOT NULL,

  CONSTRAINT ledger_entries_org_idempotency_unique
    UNIQUE (organization_id, idempotency_key),
  CONSTRAINT ledger_entries_amount_positive_check
    CHECK (amount > 0),
  CONSTRAINT ledger_entries_source_consistent_check
    CHECK (
      (source_type = 'payment'      AND source_payment_id      IS NOT NULL AND source_cash_session_id IS NULL AND source_adjustment_id IS NULL) OR
      (source_type = 'cash_session' AND source_cash_session_id IS NOT NULL AND source_payment_id      IS NULL AND source_adjustment_id IS NULL) OR
      (source_type = 'adjustment'   AND source_adjustment_id   IS NOT NULL AND source_payment_id      IS NULL AND source_cash_session_id IS NULL) OR
      (source_type = 'manual'       AND source_payment_id      IS NULL     AND source_cash_session_id IS NULL AND source_adjustment_id IS NULL)
    )
);

CREATE INDEX ledger_entries_org_account_date_idx
  ON ledger_entries (organization_id, account_id, business_date);
CREATE INDEX ledger_entries_org_date_idx
  ON ledger_entries (organization_id, business_date);
```

- **Nota sobre FKs de `source_*_id`:** Como `payments`, `cash_sessions` y `cash_adjustments` se crean en Slices 5 y 6, en Slice 2 las columnas existen con `CHECK` de consistencia y en Slices 5 y 6 se agregan las `REFERENCES` FK por migración; para ingresos/egresos directos de esta slice antes de Slice 5/6, revisar si `ledger_source_type` necesita `'manual'` o si un movimiento directo en Slice 2 usa `'adjustment'` sin FK todavía — **regla de conducta:** como `docs/architecture.md` define `ledger_source_type` como `'payment' | 'cash_session' | 'adjustment'` con sus tres FK `NOT NULL` cuando corresponda, detenerse y confirmar con el usuario/plan si los movimientos directos previos a Slice 5/6 agregan el valor `'manual'` al enum o una tabla `cash_adjustments` mínima. _(Para la ejecución vertical sin desviarse de `architecture.md`, en Slice 2 se respeta el DDL exacto y si aparece fricción al insertar movimientos manuales sin `cash_session`, reportar según la regla de conducta.)_
- RLS activada y forzada en `accounts` y `ledger_entries` por `organization_id`.

## Endpoints

| Método  | Ruta                     | Detalle                                                                                                              | Rol CASL                            |
| ------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `GET`   | `/api/v1/accounts`       | Lista cuentas activas/inactivas con saldo derivado por `SUM(ledger_entries)` y `asOf`                                | Admin, Cajero (solo caja), Contador |
| `POST`  | `/api/v1/accounts`       | Crea cuenta + entrada en `config_audit_log` (si ya existe Slice 1)                                                   | Admin                               |
| `PATCH` | `/api/v1/accounts/:id`   | Edita nombre, banco, CCI o `is_active` (sin borrar físicamente)                                                      | Admin                               |
| `GET`   | `/api/v1/ledger/entries` | Lista movimientos paginada por cursor (`accountId`, `from`, `to`), devolviendo nombre de `created_by` y `asOf`       | Admin, Contador, Cajero (su caja)   |
| `POST`  | `/api/v1/ledger/entries` | Registra movimiento con header obligatorio `Idempotency-Key`; `business_date` calculado en servidor (`America/Lima`) | Admin, Cajero                       |

## Pasos

1. Definir esquemas `accounts` y `ledger_entries` en `packages/db`, migración SQL con RLS activada/forzada y cálculo de `business_date` en servidor (`AT TIME ZONE 'America/Lima'`).
2. Configurar reglas CASL en `packages/auth` (Vendedor no ve bancos; Contador lectura; Admin gestiona cuentas).
3. Crear contratos Zod en `packages/contract` (montos como string decimal validado, nunca `number` JS) y endpoints en `apps/api` con `Idempotency-Key` y paginación por cursor.
4. Exportar `spec.json` y regenerar `packages/api-client`.
5. Agregar vocabulario en `packages/copy`: _Cajas y bancos_, _Movimientos_, _Caja_, _Banco_, _Yape o Plin_, _Entró_, _Salió_; prohibir _ledger_, _asiento_, _conciliación_.
6. Implementar UI en `apps/web`:
   - **Configuración → Cajas y bancos** (alta y edición, validación de CCI de 20 dígitos).
   - **Movimientos**: lista plana con fecha local, hora, nombre de persona, importe alineado a la derecha, hora de corte visible (`actualizado HH:MM`), estado vacío explícito.
   - Exportar componente `CashBoxSetupStep` para el Paso 2 del asistente.
7. Pruebas unitarias, integración Testcontainers (saldo derivado exacto, idempotencia ante reintento, aislamiento RLS entre 2 orgs, cálculo de `business_date` a las 23:40 hora Lima) y E2E Playwright (móvil + escritorio).
8. Build Docker producción local y demo.

## Criterios de aceptación

- El saldo nunca se almacena como contador mutable; siempre proviene de `opening_balance + SUM(in) - SUM(out)`.
- Un movimiento a las `23:40` hora de Lima (`04:40` UTC del día siguiente) guarda `business_date` correspondiente al día de Lima.
- Dos requests idénticos con el mismo `Idempotency-Key` en la misma organización producen un solo registro en `ledger_entries`.
- Ningún campo numérico monetario usa `float`/`number` en cálculos.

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

- Tests unitarios, Testcontainers (incluyendo `business_date` Lima, idempotencia y RLS) y Playwright móvil/escritorio en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + componente del Paso 2 del asistente listo.
- Demo verificada + commit propio de Slice 02.
