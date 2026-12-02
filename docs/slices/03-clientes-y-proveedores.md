# Slice 03 — Clientes y proveedores

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador o vendedor puede registrar, buscar y editar clientes y proveedores con validación preventiva de RUC (11 dígitos + dígito verificador mod-11) y DNI (8 dígitos), sin duplicados por documento.

## Demo

1. Entrar a **Clientes**:
   - Intentar escribir un RUC con último dígito incorrecto y verificar el mensaje preventivo en vivo: _«El RUC tiene 11 dígitos y termina en dígito verificador. Revisa el último número.»_
   - Registrar un cliente válido con RUC (`6`), otro con DNI (`1`) y usar búsqueda rápida por nombre o número de documento.
2. Entrar a **Proveedores**:
   - Marcar un cliente existente también como proveedor (misma fila en `counterparties`) o crear un proveedor nuevo con plazo de pago en días.
   - Intentar registrar un documento duplicado y recibir error claro RFC 9457 sin perder lo tipeado.
   - Desactivar un registro (baja lógica, nunca `DELETE` físico).
3. Verificar búsqueda sin resultados mostrando el estado explícito (_«Ningún cliente coincide con “...”» + `[Borrar búsqueda]`_) en móvil (`390×844`) y escritorio (`1280×800`).

## Depende de

Slice 00 terminada, con su demo funcionando.

## Alcance permitido

- `packages/domain/`: `src/sunat/document-types.ts` (Catálogo 06), `src/validators/ruc.ts` (`isValidRuc` con mod-11 factores `[5, 4, 3, 2, 7, 6, 5, 4, 3, 2]`), `src/validators/dni.ts` (`isValidDni`), tests Vitest
- `packages/db/`: `src/schema/counterparties.ts`, migración SQL + RLS
- `packages/auth/`: permisos CASL sobre `counterparties`
- `packages/contract/`: schemas Zod para crear, actualizar, listar/buscar con paginación por cursor
- `packages/copy/`: textos de Clientes, Proveedores, mensajes preventivos de RUC/DNI y estados vacíos en español de Perú
- `apps/api/`: módulo `counterparties` + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/clientes` y `/proveedores` (vistas filtradas para el usuario aunque compartan tabla), selector reutilizable de contraparte para Slices 4, 5 y 7

## Fuera de alcance

- Consulta automática externa a padrón RUC de SUNAT / RENIEC (solo validación algorítmica local mod-11 / longitud).
- Ventas (`sales`), compras (`purchases`) y cuentas por cobrar/pagar.
- Importador CSV de clientes/proveedores.

## Modelo de datos

```sql
CREATE TYPE counterparty_document_type AS ENUM ('1', '4', '6', '7', '0');

CREATE TABLE counterparties (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES organizations(id),
  is_customer        boolean NOT NULL DEFAULT false,
  is_supplier        boolean NOT NULL DEFAULT false,
  document_type      counterparty_document_type NOT NULL,
  document_number    varchar(20) NOT NULL,
  legal_name         text NOT NULL,
  trade_name         text NULL,
  address            text NULL,
  email              text NULL,
  phone              text NULL,
  payment_terms_days integer NOT NULL DEFAULT 0,
  is_active          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         uuid NOT NULL,
  updated_at         timestamptz NULL,
  updated_by         uuid NULL,

  CONSTRAINT counterparties_org_doc_unique
    UNIQUE (organization_id, document_type, document_number),
  CONSTRAINT counterparties_role_check
    CHECK (is_customer OR is_supplier)
);

CREATE INDEX counterparties_org_idx ON counterparties (organization_id);
```

- **Nota normativa:** antes de escribir el código de `packages/domain`, verificar los códigos vigentes del **Catálogo 06 de SUNAT** contra la tabla oficial.
- RLS activada y forzada en `counterparties` por `organization_id`.

## Endpoints

| Método  | Ruta                         | Detalle                                                                                                                                  | Rol CASL                           |
| ------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `GET`   | `/api/v1/counterparties`     | Lista paginada por cursor; filtros `role=customer\|supplier`, `q` (nombre/documento), `activeOnly`                                       | Admin, Cajero, Vendedor, Contador  |
| `GET`   | `/api/v1/counterparties/:id` | Detalle de cliente/proveedor                                                                                                             | Admin, Cajero, Vendedor, Contador  |
| `POST`  | `/api/v1/counterparties`     | Alta validando RUC/DNI en `packages/domain`; si ya existe otro rol para el mismo doc permite unificar o reporta conflicto `409` RFC 9457 | Admin, Cajero, Vendedor (clientes) |
| `PATCH` | `/api/v1/counterparties/:id` | Actualiza datos o alterna `is_active` / `is_customer` / `is_supplier`                                                                    | Admin, Cajero                      |

## Pasos

1. Verificar Catálogo 06 vigente de SUNAT; implementar `isValidRuc` (prefijos `10/15/16/17/20`, 11 dígitos, mod-11) y `isValidDni` (8 dígitos numéricos) en `packages/domain` con batería de RUCs reales válidos e inválidos.
2. Agregar `counterparties` en `packages/db`, migración y política RLS.
3. Definir reglas CASL en `packages/auth`, schemas Zod en `packages/contract`, módulo NestJS `counterparties` en `apps/api` y regenerar `spec.json` + `packages/api-client`.
4. Agregar textos en `packages/copy` (separando claramente «Clientes» y «Proveedores», nunca exponer «contraparte» en la UI).
5. Construir pantallas `/clientes` y `/proveedores` con validación en tiempo real al tipear RUC/DNI, estado vacío con acción rápida y búsqueda preservando criterio cuando no hay resultados.
6. Escribir tests unitarios, Testcontainers (unicidad por org + RLS 2 orgs + `CHECK (is_customer OR is_supplier)`) y E2E Playwright (móvil + escritorio).
7. Build Docker producción local y demo.

## Criterios de aceptación

- `isValidRuc` rechaza prefijos inválidos y errores en el dígito verificador 11.
- La base impide insertar filas con `is_customer = false AND is_supplier = false`.
- En la UI nunca aparece la palabra técnica «contraparte»; el usuario ve «Clientes» y «Proveedores».
- La búsqueda sin coincidencias mantiene lo escrito y muestra `[Borrar búsqueda]`.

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
- Textos en `packages/copy` actualizados y sin términos prohibidos.
- Demo verificada + commit propio de Slice 03.
