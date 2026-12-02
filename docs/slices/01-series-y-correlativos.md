# Slice 01 — Series y correlativos (Configuración: Comprobantes, Mi empresa, Impuestos y límites)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador puede editar los datos de su empresa, consultar tasas/umbrales legales vigentes, cargar sus series de comprobantes de venta (modo `auto` o `manual`) indicando el último número usado, ver la línea de tiempo y el próximo correlativo calculado (`last_used_correlativo + 1`), revisar «Cambios recientes» y deshacer el último cambio.

## Demo

1. Iniciar sesión como **Administrador** e ingresar a **Configuración → Mi empresa**; actualizar razón social o nombre comercial y verificar el registro en «Cambios recientes».
2. Ir a **Configuración → Impuestos y límites**; comprobar que muestra IGV (`18%`), umbral de bancarización y monto de boleta sin identificar junto a su `legal_reference` oficial.
3. Ir a **Configuración → Comprobantes**:
   - Crear serie `F001` de Factura en modo `manual` (`01/2023` a `06/2025`, `1` a `500`, sistema anterior) y cerrarla.
   - Crear serie `F001` o `F002` en modo `auto`, respondiendo «¿en qué número te quedaste en el sistema anterior?» (`500` o `0`) y marcarla como predeterminada.
   - Observar en la línea de tiempo visual que muestra «Próximo número: F001-00000501» (o `F002-00000001`).
   - Editar el último número usado ingresando un **motivo obligatorio** y luego pulsar **Deshacer** en «Cambios recientes» comprobando que se crea una entrada `action = 'revert'` sin borrar el historial.
4. Iniciar sesión como **Contador** (solo lectura visible) y como **Vendedor** (módulo oculto y `403` en API).
5. Verificar en viewport móvil (`390×844`) y escritorio (`1280×800`).

## Depende de

Slice 00 terminada, con su demo funcionando.

## Alcance permitido

- `packages/domain/`: `src/voucher.ts` (`parseVoucherId`, `formatVoucherId`, `nextCorrelativo`), `src/ruc.ts` (validación básica reutilizada en Mi empresa si aplica), tests Vitest
- `packages/db/`: `src/schema/voucher-series.ts`, `src/schema/tax-rates.ts`, `src/schema/legal-thresholds.ts`, `src/schema/config-audit-log.ts`, actualización de `src/seed.ts` (tasas y umbrales Perú con vigencia), migración SQL + RLS
- `packages/auth/`: reglas CASL para `organization`, `voucher_series`, `tax_rates`, `legal_thresholds`, `config_audit_log`
- `packages/contract/`: schemas Zod para series, empresa, tasas/umbrales y auditoría
- `packages/copy/`: textos de Configuración (Mi empresa, Comprobantes, Impuestos y límites, Cambios recientes y Paso 3 del asistente) en español de Perú
- `apps/api/`: módulos `config/organization`, `config/voucher-series`, `config/tax-rates`, `config/legal-thresholds`, `config/audit-log`, servicio de auditoría + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/configuracion`, `/configuracion/empresa`, `/configuracion/comprobantes`, `/configuracion/impuestos`, más componente reutilizable `VoucherSeriesSetupStep` (aportado para el Paso 3 del asistente de Slice 11)

## Fuera de alcance

- Emisión de ventas (`sales`), asignación transaccional de correlativos al vender (Slice 4).
- Cuentas, caja y ledger (`accounts`, `ledger_entries`, Slice 2).
- Compras (`purchases`, no usan `voucher_series`).
- Páginas de Configuración de Cajas y bancos (Slice 2), Formas de pago (Slice 5) y Usuarios (Slice 11).

## Modelo de datos

```sql
CREATE TYPE numbering_mode AS ENUM ('auto', 'manual');
CREATE TYPE tax_kind AS ENUM ('igv');
CREATE TYPE legal_threshold_kind AS ENUM ('banking_law', 'unidentified_boleta');
CREATE TYPE audit_action AS ENUM ('create', 'update', 'delete', 'revert');

CREATE TABLE voucher_series (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  voucher_type          voucher_type NOT NULL,
  series                char(4) NOT NULL,
  numbering_mode        numbering_mode NOT NULL,
  starting_correlativo  integer NOT NULL DEFAULT 1,
  last_used_correlativo integer NOT NULL DEFAULT 0,
  valid_from            date NOT NULL,
  valid_to              date NULL,
  is_default            boolean NOT NULL DEFAULT false,
  external_system       text NULL,
  notes                 text NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid NOT NULL,
  updated_at            timestamptz NULL,
  updated_by            uuid NULL,

  CONSTRAINT voucher_series_org_type_series_unique
    UNIQUE (organization_id, voucher_type, series),
  CONSTRAINT voucher_series_last_used_gte_start_check
    CHECK (last_used_correlativo >= starting_correlativo - 1),
  CONSTRAINT voucher_series_valid_range_check
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE UNIQUE INDEX voucher_series_default_active_unique
  ON voucher_series (organization_id, voucher_type)
  WHERE is_default AND valid_to IS NULL;

-- Tablas nacionales (SIN organization_id y SIN RLS; protegidas en capa de aplicación)
CREATE TABLE tax_rates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            tax_kind NOT NULL,
  rate            numeric(5,4) NOT NULL,
  valid_from      date NOT NULL,
  valid_to        date NULL,
  legal_reference text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL,

  CONSTRAINT tax_rates_valid_range_check
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE TABLE legal_thresholds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            legal_threshold_kind NOT NULL,
  amount          numeric(16,2) NOT NULL,
  currency        char(3) NOT NULL DEFAULT 'PEN',
  valid_from      date NOT NULL,
  valid_to        date NULL,
  legal_reference text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL,

  CONSTRAINT legal_thresholds_valid_range_check
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE TABLE config_audit_log (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  entity_type     text NOT NULL,
  entity_id       uuid NOT NULL,
  action          audit_action NOT NULL,
  changes         jsonb NOT NULL,
  reason          text NULL,
  changed_at      timestamptz NOT NULL DEFAULT now(),
  changed_by      uuid NOT NULL
);

CREATE INDEX config_audit_log_org_type_changed_idx
  ON config_audit_log (organization_id, entity_type, changed_at DESC);
```

- **Nota importante de esquema:** Verificar si una misma serie (ej. `F001`) puede tener un período cerrado `manual` y otro vigente `auto` en la línea de tiempo (`UNIQUE (organization_id, voucher_type, series)` vs `(organization_id, voucher_type, series, valid_from)`): respetar `docs/architecture.md`; si surge necesidad de dos tramos con igual código `F001`, detenerse y reportar antes de alterar el `UNIQUE`.
- Activar y forzar RLS en `voucher_series` y `config_audit_log` por `organization_id`.

## Endpoints

| Método  | Ruta                                                 | Detalle                                                                            | Rol CASL                  |
| ------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------- |
| `GET`   | `/api/v1/config/organization`                        | Obtiene datos de «Mi empresa»                                                      | Admin, Contador (lectura) |
| `PATCH` | `/api/v1/config/organization`                        | Actualiza datos editables + escribe `config_audit_log`                             | Admin                     |
| `GET`   | `/api/v1/config/voucher-series`                      | Lista series ordenadas por tipo y `valid_from`, con `nextCorrelativo` calculado    | Admin, Contador (lectura) |
| `POST`  | `/api/v1/config/voucher-series`                      | Crea serie + auditoría                                                             | Admin                     |
| `POST`  | `/api/v1/config/voucher-series/:id/close`            | Cierra serie (`valid_to`, quita `is_default`) + auditoría (`reason` obligatorio)   | Admin                     |
| `POST`  | `/api/v1/config/voucher-series/:id/set-default`      | Marca como predeterminada vigente en transacción + auditoría                       | Admin                     |
| `PATCH` | `/api/v1/config/voucher-series/:id/last-correlativo` | Modifica `last_used_correlativo` (**`reason` obligatorio**) + auditoría            | Admin                     |
| `GET`   | `/api/v1/config/tax-rates`                           | Lista tasas con vigencia                                                           | Admin, Contador           |
| `POST`  | `/api/v1/config/tax-rates`                           | Registra nueva vigencia (**`reason` obligatorio**) + auditoría                     | Admin                     |
| `GET`   | `/api/v1/config/legal-thresholds`                    | Lista umbrales con vigencia                                                        | Admin, Contador           |
| `POST`  | `/api/v1/config/legal-thresholds`                    | Registra nueva vigencia (**`reason` obligatorio**) + auditoría                     | Admin                     |
| `GET`   | `/api/v1/config/audit-log`                           | Paginado por cursor por `entity_type` (incluye nombre de usuario)                  | Admin, Contador           |
| `POST`  | `/api/v1/config/audit-log/:id/revert`                | Revierte último cambio escribiendo nueva entrada `action = 'revert'` (nunca borra) | Admin                     |

## Pasos

1. Implementar en `packages/domain` `parseVoucherId`, `formatVoucherId` (formato `F001-00000123`, ≥ 8 dígitos) y `nextCorrelativo(lastUsed)` + tests unitarios.
2. Agregar tablas `voucher_series`, `tax_rates`, `legal_thresholds` y `config_audit_log` en `packages/db`, migración con RLS en `voucher_series` y `config_audit_log`, y seed inicial de tasas/umbrales vigentes en Perú (IGV `0.1800`, bancarización Ley 28194 / Ley 31169 S/ 2,000, boleta sin identificar S/ 700, verificando vigencia normativa).
3. Extender CASL en `packages/auth`: solo Administrador modifica configuración; Contador solo lectura; Vendedor sin acceso (`403`).
4. Definir schemas en `packages/contract`, implementar módulos NestJS en `apps/api` con auditoría transaccional automática y regenerar `spec.json` + `packages/api-client`.
5. Agregar textos Perú en `packages/copy` (sin jerga prohibida; advertencias visibles en «Comprobantes» e «Impuestos y límites»).
6. Construir páginas web:
   - Navegación de Configuración mostrando las páginas disponibles sin mezclar temas.
   - **Comprobantes:** línea de tiempo visual por tipo de comprobante, alta con pregunta «¿En qué número te quedaste en el sistema anterior?», acciones de cerrar, marcar predeterminada y editar último número usado con motivo obligatorio.
   - **Mi empresa** e **Impuestos y límites** (mostrando `legal_reference`).
   - Panel «Cambios recientes» con botón `Deshacer` sobre la última acción.
   - Exportar componente `VoucherSeriesSetupStep` reutilizable para el Paso 3 del asistente.
7. Escribir tests de integración (Testcontainers: índice único parcial de predeterminada, aislamiento RLS, reversión append-only, permisos CASL) y E2E Playwright (móvil + escritorio).
8. Verificar build Docker de producción local y ejecutar demo.

## Criterios de aceptación

- `próximo = last_used_correlativo + 1` se respeta en todas las respuestas y pantallas (incluido `starting = 1, last_used = 0 → próximo = 1`).
- No es posible tener dos series `is_default = true` y `valid_to IS NULL` para el mismo `voucher_type` dentro de la organización.
- Editar `last_used_correlativo`, `tax_rates` o `legal_thresholds` sin `reason` falla con `422`/`400` RFC 9457.
- Pulsar `Deshacer` revierte el cambio y agrega una fila `action = 'revert'` en `config_audit_log`; nunca actualiza ni borra la fila original.
- Ningún término prohibido (_correlativo_ en UI —usar «número» / «numeración» según glosario—, _ledger_, _asiento_, etc.) aparece en el texto visible; test de `packages/copy` en verde.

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

- Tests unitarios, integración Testcontainers y E2E Playwright (móvil + escritorio) en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- Textos en `packages/copy` actualizados y paso reutilizable del asistente (Paso 3) listo.
- Demo ejecutable verificada + commit propio de Slice 01.
