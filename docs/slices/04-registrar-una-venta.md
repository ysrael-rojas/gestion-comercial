# Slice 04 — Registrar una venta (cabecera + IGV derivado + correlativo atómico)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El usuario puede registrar una venta ingresando únicamente el **Total** (en PEN o USD con tipo de cambio y equivalente en soles en vivo), mientras el sistema deriva valor de venta e IGV con la tasa vigente, asigna el número automáticamente sin colisiones o permite cargar comprobantes históricos de otro sistema con detección de duplicados y huecos.

## Demo

1. **Venta normal (`origin = 'this_system'`, serie `auto`):**
   - Tipear solo `Total: 118.00` (casilla «¿Incluye IGV?» marcada por defecto) y elegir cliente.
   - Desplegar el enlace discreto `Ver desglose` y comprobar `Subtotal: 100.00` e `IGV (18%): 18.00`.
   - Confirmar la venta y verificar que se asigna automáticamente el próximo número de `voucher_series` (`last_used_correlativo + 1`) y `internal_number` propio.
2. **Venta en USD:** ingresar `Total: USD 100.00` y tipo de cambio `3.7500`, viendo el equivalente en soles en vivo (`S/ 375.00`).
3. **Carga histórica (`origin = 'external'`, serie `manual` o cerrada):**
   - Cargar factura `F001-45` y luego `F001-47` con `sunat_status = 'accepted'`; observar el aviso no bloqueante de hueco («`F001-00000046` no está registrado») con botones `[Cargar igual]` y `[Marcar como anulado]`.
   - Pulsar `[Marcar como anulado]` para ocupar `46` con un comprobante en cero sin cliente.
   - Intentar cargar una `F001-45` duplicada y verificar el bloqueo duro: _«Ya existe una factura F001-00000045... Revisa el número.»_
4. **Concurrencia:** lanzar 2 confirmaciones simultáneas en modo `auto` y comprobar que obtienen números consecutivos distintos sin error ni colisión.

## Depende de

Slice 01 y Slice 03 terminadas, con sus demos funcionando.

## Alcance permitido

- `packages/domain/`: `src/sunat/voucher-types.ts` (Catálogo 01: `01`, `03`, `07`, `08`, `12`), `src/tax/igv.ts` (`valorDeVenta`, `igvDesdeTotal`, `totalDesdeValor` en `Decimal` con redondeo explícito), tests Vitest
- `packages/db/`: `src/schema/sales.ts`, migración SQL (`uuidv7()`, índices parciales, todos los `CHECK` y RLS)
- `packages/auth/`: permisos CASL para crear/ver ventas y anular (`void` solo Administrador)
- `packages/contract/`: schemas Zod de venta, histórico, anulado de relleno (`void-gap`) y paginación por cursor
- `packages/copy/`: textos de ventas, «Ver desglose», avisos de hueco/serie cerrada/fuera de rango y bloqueo de duplicado en español de Perú
- `apps/api/`: módulo `sales` (snapshot `igv_rate`, asignación atómica con `SELECT ... FOR UPDATE`, detección de huecos y duplicados) + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/ventas` y `/ventas/nueva` (con soporte de histórico), detalle/vista de boleta o factura

## Fuera de alcance

- Cobro en 3 toques, medios de pago y movimientos en ledger (`payments`, `payment_obligations`, Slice 5).
- Detalle de ítems, inventario o emisión electrónica a SUNAT (Slice 13).
- Compras (`purchases`, Slice 7).

## Modelo de datos

```sql
CREATE TYPE document_status AS ENUM ('draft', 'confirmed', 'voided');
CREATE TYPE document_origin AS ENUM ('this_system', 'external');
CREATE TYPE sunat_status AS ENUM ('not_applicable', 'pending', 'accepted', 'observed', 'rejected', 'voided');

CREATE TABLE sales (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id    uuid NOT NULL REFERENCES organizations(id),
  internal_number    bigint NOT NULL,
  voucher_type       voucher_type NOT NULL,
  series             char(4) NULL,
  correlativo        integer NULL,
  issue_date         date NOT NULL,
  counterparty_id    uuid NULL REFERENCES counterparties(id),
  currency           char(3) NOT NULL DEFAULT 'PEN',
  exchange_rate      numeric(16,4) NULL,
  subtotal           numeric(16,2) NOT NULL,
  discount_amount    numeric(16,2) NOT NULL DEFAULT 0,
  igv_rate           numeric(5,4) NOT NULL DEFAULT 0.1800,
  igv_amount         numeric(16,2) NOT NULL,
  other_taxes_amount numeric(16,2) NOT NULL DEFAULT 0,
  total              numeric(16,2) NOT NULL,
  status             document_status NOT NULL DEFAULT 'draft',
  notes              text NULL,

  origin             document_origin NOT NULL DEFAULT 'this_system',
  sunat_status       sunat_status NOT NULL DEFAULT 'not_applicable',
  cdr_url            text NULL,
  cpe_hash           varchar(64) NULL,
  xml_url            text NULL,
  ose_provider       text NULL,
  sunat_response     jsonb NULL,

  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         uuid NOT NULL,
  updated_at         timestamptz NULL,
  updated_by         uuid NULL,

  CONSTRAINT sales_org_internal_number_unique
    UNIQUE (organization_id, internal_number),
  CONSTRAINT sales_total_consistent
    CHECK (subtotal - discount_amount + igv_amount + other_taxes_amount = total),
  CONSTRAINT sales_currency_exchange_rate_check
    CHECK (currency = 'PEN' OR exchange_rate IS NOT NULL),
  CONSTRAINT sales_sunat_status_requires_number_check
    CHECK (sunat_status = 'not_applicable' OR (series IS NOT NULL AND correlativo IS NOT NULL)),
  CONSTRAINT sales_non_voided_requires_counterparty_check
    CHECK (status = 'voided' OR counterparty_id IS NOT NULL)
);

CREATE UNIQUE INDEX sales_org_voucher_number_unique
  ON sales (organization_id, voucher_type, series, correlativo)
  WHERE correlativo IS NOT NULL;

CREATE INDEX sales_org_issue_date_idx ON sales (organization_id, issue_date DESC);
```

- RLS activada y forzada en `sales` por `organization_id`.
- `internal_number` se asigna siempre de forma secuencial por organización en la transacción (sin huecos internos), independiente de `series` y `correlativo`.

## Endpoints

| Método | Ruta                         | Detalle                                                                                                                                      | Rol CASL                                    |
| ------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `GET`  | `/api/v1/sales`              | Lista paginada por cursor (`from`, `to`, `status`, `q`), sin exponer `internal_number` en UI                                                 | Admin, Cajero, Vendedor (propias), Contador |
| `GET`  | `/api/v1/sales/:id`          | Detalle de comprobante (con desglose y estado SUNAT si es histórico)                                                                         | Admin, Cajero, Vendedor (propias), Contador |
| `POST` | `/api/v1/sales`              | Crea y confirma venta (`this_system` con `SELECT ... FOR UPDATE` en `voucher_series`, o `external` validando duplicados y retornando avisos) | Admin, Cajero, Vendedor                     |
| `POST` | `/api/v1/sales/void-gap`     | Crea comprobante anulado de relleno (`status = 'voided'`, importes en `0.00`, `counterparty_id = null`) para ocupar un hueco                 | Admin                                       |
| `POST` | `/api/v1/sales/:id/void`     | Anula comprobante cambiando `status = 'voided'` (nunca `DELETE`)                                                                             | Admin                                       |
| `GET`  | `/api/v1/sales/check-number` | Pre-validación en vivo de número manual: detecta duplicado (error), hueco, serie cerrada o fuera de rango (avisos)                           | Admin, Cajero                               |

## Pasos

1. Implementar en `packages/domain` Catálogo 01 y funciones `Decimal` de IGV (`valorDeVenta`, `igvDesdeTotal`, `totalDesdeValor`), garantizando que `subtotal + igv_amount === total` exactamente a 2 decimales (`ROUND_HALF_UP`).
2. Agregar `sales` en `packages/db`, migración SQL con todos los `CHECK`, índice único parcial y RLS.
3. Actualizar CASL en `packages/auth` (Vendedor ve solo sus ventas y no puede anular ni cargar históricos si no corresponde; Administrador puede todo; Contador solo lectura).
4. Implementar servicio transaccional en `apps/api`:
   - Busca `tax_rates` vigente en `issue_date` y guarda snapshot en `igv_rate`.
   - En modo `auto`: `SELECT ... FOR UPDATE` sobre `voucher_series`, asigna `last_used_correlativo + 1` y actualiza `voucher_series`.
   - En modo `manual`: actualiza `last_used_correlativo` al máximo visto, bloquea duplicados y devuelve avisos estructurados (hueco, serie cerrada, fuera de rango).
   - Exportar `spec.json` y regenerar `packages/api-client`.
5. Actualizar `packages/copy` (manteniendo «valor de venta» oculto en flujo normal; solo visible al abrir `Ver desglose`).
6. Construir `/ventas` y `/ventas/nueva` en `apps/web`: campo único `Total`, casilla «¿Incluye IGV?» marcada por defecto, `Ver desglose` colapsable, cálculo en soles en vivo para USD, flujo de histórico (`origin = 'external'` y `sunat_status`) con acción `[Marcar como anulado]`.
7. Tests: unitarios `Decimal`, Testcontainers (**concurrencia real de 2 confirmaciones simultáneas** + `CHECK` + RLS), Playwright móvil/escritorio.
8. Build Docker producción local y demo.

## Criterios de aceptación

- `SELECT ... FOR UPDATE` impide correlativos repetidos bajo concurrencia.
- Ningún comprobante en `this_system` sin `sunat_status = 'not_applicable'` puede quedar sin serie/número.
- El usuario nunca tipea valor de venta ni IGV en el flujo normal; todo sale de `Total`.
- Los huecos nunca bloquean el guardado; solo el duplicado bloquea con mensaje claro.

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

- Tests unitarios, Testcontainers (con concurrencia) y Playwright móvil/escritorio en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + `spec.json` commiteado.
- Demo verificada + commit propio de Slice 04.
