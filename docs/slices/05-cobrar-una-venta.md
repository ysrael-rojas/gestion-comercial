# Slice 05 — Cobrar una venta (flujo de 3 toques + formas de pago)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El vendedor puede cobrar una venta en máximo 3 toques desde celular, tablet o teclado de PC (sin tocar el mouse), respetando las reglas de bancarización y boleta sin identificar, configurando las formas de pago y viendo la caja o banco actualizarse al instante sin riesgo de cobro doble.

## Demo

1. **Configuración → Formas de pago** (como Administrador): activar y ordenar Yape primero, luego Efectivo, Plin, Tarjeta y Transferencia, marcando cuáles piden número de operación (`requires_reference`).
2. **Pantalla inicial del Vendedor** en móvil (`390×844`):
   - Ver sin scroll los 3 únicos elementos: botón gigante **`Cobrar`**, **`Hoy cobré: S/ ...`** con hora de actualización y **`Mis ventas de hoy`**.
3. **Cobro en 3 toques:**
   - Tocar `Cobrar` → tipear `118` (teclado numérico con foco automático, cliente «Sin identificar» por defecto) → tocar `Yape` (botón ≥ 44×44 px con ícono y texto, ingresando referencia si corresponde) → ver `✓ Listo. Cobraste S/ 118.00 en Yape` + `[Ver boleta]` `[Nueva venta]`.
   - Repetir el flujo en escritorio (`1280×800`) completándolo únicamente con teclado (`Enter`).
4. **Prevención de bancarización y recuperación:**
   - Ingresar un monto superior al umbral vigente de bancarización (`legal_thresholds`, ej. `S/ 2,500`): el botón `Efectivo` aparece deshabilitado con texto visible al lado y enlace alcanzable por teclado `[¿Por qué?]`.
   - Simular fallo de red al cobrar y confirmar que aparece: _«El pago no se guardó. Puedes reintentar tranquilo: no se va a cobrar dos veces.»_, manteniendo lo tipeado; al reintentar con la misma `Idempotency-Key`, se registra una sola vez.
5. **Reversión (Administrador):** anular/revertir el pago y verificar que queda `status = 'reversed'` con el contra-movimiento en `ledger_entries` (nunca borrado).

## Depende de

Slice 02 y Slice 04 terminadas, con sus demos funcionando.

## Alcance permitido

- `packages/domain/`: `src/sunat/payment-methods.ts` (Catálogo 59 + billeteras), `src/rules/banking-law.ts` (validación contra `legal_thresholds` recibidos, sin hardcodear en UI), `src/rules/unidentified-boleta.ts`, tests Vitest
- `packages/db/`: `src/schema/payment-method-configs.ts`, `src/schema/payment-obligations.ts`, `src/schema/payments.ts`, `src/schema/payment-allocations.ts`, actualización de FK `ledger_entries.source_payment_id -> payments(id)` + triggers/checks de invariantes de suma + migración SQL + RLS + seed inicial de `payment_method_configs`
- `packages/auth/`: permisos CASL para pagos, cobros, reversión y configuración de formas de pago
- `packages/contract/`: schemas Zod para cobro rápido (`collect`), pagos, reversión y configuración de formas de pago
- `packages/copy/`: textos de pantalla Vendedor, flujo de 3 toques, prevención accesible, error recuperable de idempotencia y Paso 4 del asistente en español de Perú
- `apps/api/`: módulos `payments` (cobro atómico venta + obligación + pago + asignación + `ledger_entry`, reversión append-only) y `config/payment-methods` + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: pantalla inicial del Vendedor `/`, flujo `/cobrar`, `/configuracion/formas-de-pago`, componente reutilizable `PaymentMethodsSetupStep` (aportado para Paso 4 del asistente de Slice 11)

## Fuera de alcance

- Venta al crédito / cuotas (`Fiado`, Slice 9; en Slice 5 el botón `Fiado` aún no habilita plan de cuotas o permanece diferido a Slice 9).
- Apertura/cierre de caja por denominaciones (`cash_sessions`, Slice 6).
- Pago de compras (`purchases`, Slice 7).
- Impresión en ticketera térmica (decisión diferida posterior a Slice 5).

## Modelo de datos

```sql
CREATE TYPE payment_direction AS ENUM ('in', 'out');
CREATE TYPE obligation_kind AS ENUM ('receivable', 'payable');
CREATE TYPE payment_kind AS ENUM ('sale', 'purchase');
CREATE TYPE obligation_status AS ENUM ('pending', 'partial', 'settled');
CREATE TYPE payment_status AS ENUM ('settled', 'reversed');
CREATE TYPE payment_method AS ENUM (
  '001', '003', '005', '006', '007', '008', '009', '013', '014', 'yape', 'plin'
);

CREATE TABLE payment_method_configs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES organizations(id),
  method             payment_method NOT NULL,
  is_enabled         boolean NOT NULL DEFAULT true,
  display_order      integer NOT NULL DEFAULT 100,
  requires_reference boolean NOT NULL DEFAULT false,
  label_override     text NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NULL,

  CONSTRAINT payment_method_configs_org_method_unique
    UNIQUE (organization_id, method)
);

CREATE TABLE payment_obligations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  kind            obligation_kind NOT NULL,
  sale_id         uuid NULL REFERENCES sales(id),
  purchase_id     uuid NULL,
  due_date        date NOT NULL,
  expected_amount numeric(16,2) NOT NULL,
  status          obligation_status NOT NULL DEFAULT 'pending',
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL,

  CONSTRAINT payment_obligations_exactly_one_doc_check
    CHECK ((sale_id IS NULL) <> (purchase_id IS NULL)),
  CONSTRAINT payment_obligations_expected_positive_check
    CHECK (expected_amount > 0)
);

CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id  uuid NOT NULL REFERENCES organizations(id),
  direction        payment_direction NOT NULL,
  kind             payment_kind NOT NULL,
  sale_id          uuid NULL REFERENCES sales(id),
  purchase_id      uuid NULL,
  account_id       uuid NOT NULL REFERENCES accounts(id),
  method           payment_method NOT NULL,
  reference_number text NULL,
  amount           numeric(16,2) NOT NULL,
  currency         char(3) NOT NULL DEFAULT 'PEN',
  exchange_rate    numeric(16,4) NULL,
  payment_date     date NOT NULL,
  status           payment_status NOT NULL DEFAULT 'settled',
  idempotency_key  text NOT NULL,
  note             text NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid NOT NULL,

  CONSTRAINT payments_org_idempotency_unique
    UNIQUE (organization_id, idempotency_key),
  CONSTRAINT payments_exactly_one_doc_check
    CHECK ((sale_id IS NULL) <> (purchase_id IS NULL)),
  CONSTRAINT payments_amount_positive_check
    CHECK (amount > 0)
);

CREATE TABLE payment_allocations (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id  uuid NOT NULL REFERENCES organizations(id),
  payment_id       uuid NOT NULL REFERENCES payments(id),
  obligation_id    uuid NOT NULL REFERENCES payment_obligations(id),
  allocated_amount numeric(16,2) NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT payment_allocations_positive_check
    CHECK (allocated_amount > 0)
);
```

- **Nota normativa:** verificar **Anexo 8 / Catálogo 59 vigente de SUNAT** y umbral vigente de bancarización (Ley 28194 / Ley 31169) antes de codificar.
- Agregar FK `ledger_entries.source_payment_id REFERENCES payments(id)` y triggers en PostgreSQL garantizando:
  - `SUM(payment_allocations.allocated_amount)` por `payment_id` ≤ `payments.amount`.
  - `SUM(payment_allocations.allocated_amount)` por `obligation_id` ≤ `payment_obligations.expected_amount`.
- Activar y forzar RLS en las 4 tablas por `organization_id`.

## Endpoints

| Método | Ruta                             | Detalle                                                                                                                                                                                                                                      | Rol CASL                |
| ------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `GET`  | `/api/v1/config/payment-methods` | Lista formas configuradas ordenadas por `display_order` + umbrales vigentes                                                                                                                                                                  | Todos (lectura), Admin  |
| `PUT`  | `/api/v1/config/payment-methods` | Actualiza orden, habilitación, `requires_reference`, `label_override` + auditoría                                                                                                                                                            | Admin                   |
| `POST` | `/api/v1/sales/collect`          | **Cobro atómico en 3 toques** (`Idempotency-Key` obligatorio): crea/usa contraparte (o «Sin identificar» bajo umbral), crea venta con correlativo `auto`, `payment_obligation` (`settled`), `payment`, `payment_allocation` y `ledger_entry` | Admin, Cajero, Vendedor |
| `POST` | `/api/v1/payments`               | Registra cobro sobre venta existente (`Idempotency-Key` obligatorio)                                                                                                                                                                         | Admin, Cajero, Vendedor |
| `POST` | `/api/v1/payments/:id/reverse`   | Revierte pago (`Idempotency-Key` obligatorio): marca `status = 'reversed'`, revierte asignaciones/estado de obligación y escribe contra-asiento en `ledger_entries`                                                                          | Admin                   |
| `GET`  | `/api/v1/seller/today`           | Devuelve `hoyCobre` (con `asOf`) y últimas ventas del día del vendedor autenticado                                                                                                                                                           | Vendedor, Cajero, Admin |

## Pasos

1. Verificar Catálogo 59 SUNAT y montos vigentes de bancarización y boleta sin identificar; implementar reglas puras en `packages/domain`.
2. Crear tablas `payment_method_configs`, `payment_obligations`, `payments`, `payment_allocations`, FK en `ledger_entries`, triggers de invariante de suma y RLS en `packages/db`.
3. Configurar permisos CASL en `packages/auth` y contratos Zod en `packages/contract` (`Idempotency-Key` requerido).
4. Implementar en `apps/api` la transacción atómica de `/sales/collect` (resolución automática de boleta `03` vs factura `01` por RUC del cliente, verificación de umbrales, `SELECT ... FOR UPDATE` en `voucher_series`, idempotencia) y `/payments/:id/reverse`. Regenerar `spec.json` y `packages/api-client`.
5. Actualizar `packages/copy` (asegurando cero términos prohibidos y mensajes de error recuperables).
6. Construir en `apps/web`:
   - **Pantalla inicial del Vendedor**: solo `Cobrar`, `Hoy cobré` con hora, y `Mis ventas de hoy` (sin scroll en `390×844`).
   - **Flujo `Cobrar` en 3 toques**: `inputMode="decimal"`, foco automático, botones ≥ 44×44 px con ícono + texto en el orden de `display_order`, operación completa con teclado y `Enter`, prevención accesible en bancarización y boleta sin identificar, reintento con preservación de `idempotencyKey` generada en cliente.
   - **Configuración → Formas de pago** + `PaymentMethodsSetupStep` reutilizable.
7. Tests: unitarios de reglas, Testcontainers (idempotencia doble envío, trigger de exceso en `payment_allocations`, reversión en ledger, RLS 2 orgs), Playwright con simulación de error de red + reintento en viewport móvil y escritorio (solo teclado).
8. Build Docker producción local y demo.

## Criterios de aceptación

- Cobrar una venta requiere máximo 3 toques desde la pantalla del vendedor y 0 cálculos mentales del usuario.
- Los botones deshabilitados por bancarización tienen explicación visible adyacente y enlace «¿Por qué?» enfocable por teclado.
- Reintentar tras corte de red conserva el monto tipeado y la misma `idempotency_key`, evitando doble cobro en Postgres.
- `label_override` solo cambia la etiqueta visual; en base siempre se persiste el código `payment_method`.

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

- Tests unitarios, Testcontainers y Playwright móvil/escritorio (incluido flujo solo teclado y fallo/reintento) en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + componente Paso 4 del asistente listo.
- Demo verificada + commit propio de Slice 05.
