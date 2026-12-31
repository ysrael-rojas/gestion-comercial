# Slice 12 — DataTable unificado (especificación retrospectiva)

> **Estado:** Implementada y verificada en `dev` (endurecida en Oleadas 2B y 3).

## Objetivo

Reemplazar listas y paginaciones heterogéneas por un componente único `DataTable` (`packages/ui-web`) sincronizado con la URL (`useUrlTableState`) y paginación/ordenamiento server-side consistentes en Ventas, Compras, Clientes/Proveedores, Movimientos, Por cobrar/pagar y Caja.

## Alcance entregado

- Componente modular `packages/ui-web/src/components/ui/data-table.tsx` (`toolbar`, `pagination`, `skeleton`, `use-table-preferences`).
- Persistencia de densidad y columnas visibles por `tableId`, paginación numerada con selector de tamaño, ordenamiento controlado y estado de URL.
- Render móvil adaptado (`renderMobileCard`) y esqueleto responsive sin flash SSR.
- Contratos y endpoints backend con `page`, `limit`, `sortBy`, `sortDir` y `totalCount`.

## Verificación

- Integración PG18: `apps/api/tests/integration/datatable-pagination.integration.test.ts`.
- E2E Playwright: `apps/web/tests/e2e/datatable-pagination.spec.ts` (desktop y mobile).
