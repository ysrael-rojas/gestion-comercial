# Slice 13 — Recibos de pago `RP-XXXXXX` (especificación retrospectiva)

> **Estado:** Implementada y verificada en `dev` (endurecida en Oleadas 2A, 2B y 3).

## Objetivo

Emitir recibos de pago correlativos `RP-XXXXXX` para cobros y pagos (incluyendo vuelto en efectivo y fecha histórica `paymentDate`), con vista imprimible tipo ticket 80mm, descarga PDF y trazabilidad de anulación cuando el pago se revierte.

## Alcance entregado

- Tabla `payment_receipts` con RLS, correlativo atómico por organización y snapshot inmutable del pago.
- Endpoints `GET /api/v1/payment-receipts`, `GET /api/v1/payment-receipts/:id` y `GET /api/v1/payment-receipts/:id/pdf` (renderizado con `@react-pdf/renderer` en `receipt-pdf.renderer.ts`).
- Diálogo web `PaymentReceiptDialog` con descarga binaria segura (`download.ts`), impresión térmica 80mm y badge de anulación.

## Verificación

- Integración PG18: `apps/api/tests/integration/payment-receipts-slice13.integration.test.ts` y carreras `Promise.all` en `production-hardening-and-races.integration.test.ts`.
- E2E Playwright: `apps/web/tests/e2e/payment-receipts-slice13.spec.ts` (desktop y mobile).
