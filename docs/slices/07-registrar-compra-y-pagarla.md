# Slice 07 — Registrar una compra y pagarla

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador o cajero puede cargar facturas o boletas de proveedores ingresando libremente su serie y número (con sugerencia de series usadas antes por ese proveedor), evitando facturas duplicadas por proveedor, marcando si da derecho a uso del IGV y registrando el pago de salida desde caja o banco.

## Demo

1. Entrar a **Compras → Nueva compra**:
   - Seleccionar un proveedor (Slice 3) y comprobar que el campo de serie sugiere las series previas de ese proveedor, pero permite escribir cualquier serie nueva libremente.
   - Cargar factura `F001-45` ingresando solo el **Total** (`S/ 236.00`), marcando el check en lenguaje llano para crédito fiscal (sin exponer la jerga «crédito fiscal» en el título visible si es término prohibido; usar frase llana como _«Factura válida para descontar IGV»_) y pagarla al contado desde Banco o Caja (`Idempotency-Key`).
2. Cargar factura `F001-47` del mismo proveedor y ver el aviso no bloqueante: _«De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?»_
3. Intentar cargar otra vez `F001-45` del **mismo proveedor** → bloqueo duro: _«Ya tienes cargada la factura F001-00000045 de este proveedor.»_
4. Cargar `F001-45` de un **segundo proveedor distinto** → permitido sin conflicto.
5. Verificar el egreso (`direction = 'out'`) reflejado en **Movimientos** y el saldo de la cuenta descontado, en móvil (`390×844`) y escritorio (`1280×800`).

## Depende de

Slice 03 y Slice 05 terminadas, con sus demos funcionando.

## Alcance permitido

- `packages/db/`: `src/schema/purchases.ts`, actualización de FK `payment_obligations.purchase_id` y `payments.purchase_id` → `purchases(id)`, migración SQL (`uuidv7()`, `UNIQUE` con `supplier_id`, `CHECK`, RLS)
- `packages/auth/`: permisos CASL sobre `purchases` y pagos `direction = 'out'`
- `packages/contract/`: schemas Zod de compras, pre-validación de duplicados/huecos por proveedor, pago de compra y paginación por cursor
- `packages/copy/`: textos de Compras, avisos de duplicado/hueco por proveedor y descripción llana de `is_credit_fiscal` (sin violar lista negra de jerga)
- `apps/api/`: módulo `purchases` + extensión de `payments` para `direction = 'out'` y `purchase_id` + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/compras`, `/compras/nueva`, detalle y botón de pago

## Fuera de alcance

- Tabla `voucher_series` para compras (las compras NO tienen lista cerrada de series).
- Lógica de detracciones, percepciones y retenciones (las columnas existen en `0` / `NULL` reservadas para Slice 13).
- Detalle de ítems o inventario (Slice 13).
- Cuotas múltiples de pago a proveedores (Slice 9).

## Modelo de datos

```sql
CREATE TABLE purchases (
  id                      uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id         uuid NOT NULL REFERENCES organizations(id),
  internal_number         bigint NOT NULL,
  supplier_id             uuid NOT NULL REFERENCES counterparties(id),
  voucher_type            voucher_type NOT NULL,
  series                  char(4) NOT NULL,
  correlativo             integer NOT NULL,
  issue_date              date NOT NULL,
  currency                char(3) NOT NULL DEFAULT 'PEN',
  exchange_rate           numeric(16,4) NULL,
  subtotal                numeric(16,2) NOT NULL,
  discount_amount         numeric(16,2) NOT NULL DEFAULT 0,
  igv_rate                numeric(5,4) NOT NULL DEFAULT 0.1800,
  igv_amount              numeric(16,2) NOT NULL,
  other_taxes_amount      numeric(16,2) NOT NULL DEFAULT 0,
  total                   numeric(16,2) NOT NULL,
  is_credit_fiscal        boolean NOT NULL DEFAULT false,
  status                  document_status NOT NULL DEFAULT 'confirmed',
  notes                   text NULL,

  -- Reservados para Slice 13
  detraccion_amount       numeric(16,2) NOT NULL DEFAULT 0,
  detraccion_rate         numeric(5,4) NULL,
  detraccion_bank_account text null,
  retencion_amount        numeric(16,2) NOT NULL DEFAULT 0,
  percepcion_amount       numeric(16,2) NOT NULL DEFAULT 0,

  origin                  document_origin NOT NULL DEFAULT 'external',
  sunat_status            sunat_status NOT NULL DEFAULT 'accepted',
  cdr_url                 text NULL,
  cpe_hash                varchar(64) NULL,
  xml_url                 text NULL,
  ose_provider            text NULL,
  sunat_response          jsonb NULL,

  created_at              timestamptz NOT NULL DEFAULT now(),
  created_by              uuid NOT NULL,
  updated_at              timestamptz NULL,
  updated_by              uuid NULL,

  CONSTRAINT purchases_org_internal_number_unique
    UNIQUE (organization_id, internal_number),
  CONSTRAINT purchases_org_supplier_voucher_unique
    UNIQUE (organization_id, supplier_id, voucher_type, series, correlativo),
  CONSTRAINT purchases_total_consistent
    CHECK (subtotal - discount_amount + igv_amount + other_taxes_amount = total),
  CONSTRAINT purchases_currency_exchange_rate_check
    CHECK (currency = 'PEN' OR exchange_rate IS NOT NULL)
);

CREATE INDEX purchases_org_issue_date_idx ON purchases (organization_id, issue_date DESC);
```

- Agregar FK `payment_obligations.purchase_id REFERENCES purchases(id)` y `payments.purchase_id REFERENCES purchases(id)`.
- Activar y forzar RLS en `purchases` por `organization_id`.

## Endpoints

| Método | Ruta                                    | Detalle                                                                                                                                                          | Rol CASL                |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `GET`  | `/api/v1/purchases`                     | Lista paginada por cursor (`from`, `to`, `supplierId`, `status`)                                                                                                 | Admin, Cajero, Contador |
| `GET`  | `/api/v1/purchases/:id`                 | Detalle de compra y estado de pago                                                                                                                               | Admin, Cajero, Contador |
| `GET`  | `/api/v1/suppliers/:id/purchase-series` | Lista de series ya vistas para ese proveedor (autocompletado)                                                                                                    | Admin, Cajero           |
| `POST` | `/api/v1/purchases`                     | Registra compra (snapshot `igv_rate`, valida duplicado por `supplier_id`, devuelve avisos de hueco; opcionalmente registra pago inmediato con `Idempotency-Key`) | Admin, Cajero           |
| `POST` | `/api/v1/purchases/:id/pay`             | Registra pago de salida (`direction = 'out'`, `Idempotency-Key` obligatorio)                                                                                     | Admin, Cajero           |
| `POST` | `/api/v1/purchases/:id/void`            | Anula compra (y revierte pagos si corresponde)                                                                                                                   | Admin                   |

## Pasos

1. Definir tabla `purchases` y FKs en `payment_obligations` / `payments` dentro de `packages/db`, con migración y RLS.
2. Configurar CASL en `packages/auth` (Vendedor no accede a compras; Contador solo lectura).
3. Definir schemas en `packages/contract` y módulo `purchases` en `apps/api`:
   - Derivación de `subtotal` e `igv_amount` desde `total` en `Decimal`.
   - Snapshot de `igv_rate` vigente en `issue_date`.
   - Detección de duplicado por `(organization_id, supplier_id, voucher_type, series, correlativo)` y aviso de huecos por proveedor.
   - Pago `direction = 'out'` validando bancarización cuando supera el umbral legal.
   - Regenerar `spec.json` y `packages/api-client`.
4. Actualizar `packages/copy` (cuidando no exponer el término técnico «crédito fiscal» literalmente en pantalla).
5. Construir `/compras` y `/compras/nueva` en `apps/web` con autocompletado no restrictivo de series del proveedor, mensajes de hueco/duplicado y flujo de pago.
6. Tests: Testcontainers (unicidad por proveedor permitiendo misma serie/número en distinto proveedor, RLS 2 orgs, pago `direction = 'out'` en ledger) y Playwright móvil/escritorio.
7. Build Docker producción local y demo.

## Criterios de aceptación

- `F001-45` del Proveedor A bloquea un segundo intento del Proveedor A, pero permite `F001-45` del Proveedor B.
- El usuario puede escribir cualquier serie válida de 4 caracteres sin estar preconfigurada.
- Pagar una compra genera `payments` (`direction = 'out'`) y `ledger_entries` (`direction = 'out'`) con `Idempotency-Key`.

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
- Demo verificada + commit propio de Slice 07.
