---

title: "Oleada 2B — Refactorización Frontend, UI/UX y Accesibilidad"
status: done
gates: 1
tier: 1
updated: 2026-12-30
---

# Spec — Oleada 2B: Frontend, UI/UX y Accesibilidad

## 1. Objetivo

Eliminar la duplicación transversal (`api.ts`, 29 copias de `format*`/`createIdempotencyKey`), descomponer los 7 componentes gigantes de `apps/web` y `packages/ui-web`, cerrar las brechas de accesibilidad móvil/teclado (`44×44px`, `Sheet`, ARIA, contraste, Ley 28194) y pulir copy/estados UX sin romper ningún flujo, contrato HTTP ni selector de Playwright E2E, en **1 commit limpio en `dev`**.

## 2. Decisiones cerradas y versiones verificadas

- **Alcance:** Oleada 2B completa en 1 commit.
- **Verificación:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` + **Playwright E2E local** (desktop + mobile) sobre los flujos tocados.
- **Stack verificado:** `next@16.4.6`, `react@19.3.1`, `@tanstack/react-query@5.108.4`, `@tanstack/react-table@^8.21.3`, `radix-ui@^1.8.1`, `tailwindcss@4.3.5`, `@playwright/test@1.65.1`.
- **No-objetivos:** cero cambios en BD, auth/permisos, contratos OpenAPI/`apps/api`, CI/CD ni endurecimiento productivo (Oleada 3).

## 3. Invariantes y casos borde

- **Cero regresiones de selectores y rutas:** preservar las 26 rutas de Next.js, todos los `data-testid` existentes (en particular `mobile-menu-open` y `mobile-menu-drawer` en `sidebar-shell.tsx`) y el comportamiento probado por Playwright.
- **Imports sin alias `@/`:** `apps/web/tsconfig.json` no define alias `@/`; todos los imports internos deben ser relativos.
- **Formato único Perú (`S/ 1,234.56` / `US$ 1,234.56`):** consolidar copias de `formatMoney*` y helpers Lima en `apps/web/src/lib/format.ts` e `idempotency.ts` (con `crypto.randomUUID()`).
- **Hidratación SSR sin flash móvil en `DataTable`:** evitar render desktop inicial en móvil antes de hidratar sin duplicar controles interactivos en el DOM.
- **Accesibilidad y copy MYPE:** controles interactivos clave ≥ `44×44px`, botón cerrar en `Dialog`/`Sheet` de `44×44px` con `"Cerrar"`, explicación inline accesible por teclado para medios bloqueados por Ley 28194 y cero términos prohibidos de `packages/copy`.

## 4. Criterios de aceptación

- [x] **CA-1 (Base compartida `apps/web/src/lib/`):** `format.ts`, `idempotency.ts`, `download.ts` y `api.ts` modularizado en `apps/web/src/lib/api/*.ts` (barrel retrocompatible en `api.ts`).
- [x] **CA-2 (`packages/ui-web` y `DataTable`):** `dialog.tsx` y `sheet.tsx` con botón cerrar `44×44px` y `"Cerrar"`; `data-table.tsx` modularizado sin flash móvil SSR, con `onRetry`, ARIA `role="menu"`, sin `.replace(...)` en paginación, contraste corregido y targets táctiles accesibles.
- [x] **CA-3 (Navegación móvil y accesibilidad global):** `sidebar-shell.tsx` migra su drawer móvil manual a `Sheet` preservando `data-testid="mobile-menu-drawer"` y `mobile-menu-open`, con targets `44×44px`.
- [x] **CA-4 (Módulo de pagos unificado y Ley 28194):** extraer `PaymentPartsEditor` y `usePaymentMethodsAndAccounts` compartidos entre `batch-payment-dialog.tsx` y `record-payment-dialog.tsx`, limpiar `downloadError` en `payment-receipt-dialog.tsx` y añadir explicación inline accesible por teclado para Ley 28194.
- [x] **CA-5 (Descomposición de reportes, ventas, compras, obligaciones y caja):** dividir `report-detail-view.tsx` (`views/*` con `useMemo` + `searchParams` + `try/catch` en `redownload`), extraer `VoucherAmountSection`/`CurrencyExchangeBox`/`VoidDocumentDialog` en ventas y compras (`inputMode="numeric"`, progreso en `voidGapMutation`, miles en IGV), y dividir sub-vistas de `obligations-view.tsx` y `cash-session-view.tsx`.
- [x] **CA-6 (Verificación integral + Playwright E2E):** `pnpm lint` (0 errores/0 warnings), `pnpm typecheck`, `pnpm test`, `pnpm build` y Playwright E2E local en verde sobre los flujos tocados (desktop + mobile).

## 5. Plan de slices ejecutables

- [x] **Slice 1 — Helpers web y `lib/api` modular** _(CA-1)_
- [x] **Slice 2 — `packages/ui-web`: `Dialog`, `Sheet` y `DataTable` modular** _(CA-2)_
- [x] **Slice 3 — `SidebarShell` con `Sheet` y ergonomía táctil global** _(CA-3)_
- [x] **Slice 4 — Pagos compartidos y Ley 28194 accesible** _(CA-4)_
- [x] **Slice 5 — Descomposición de Reportes, Ventas, Compras, Obligaciones y Caja** _(CA-5)_
- [x] **Slice 6 — Verificación integral + Playwright E2E + cierre spec** _(CA-6)_
