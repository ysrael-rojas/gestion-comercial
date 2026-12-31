# Slice 14 — Pagos multi-comprobante por cliente y proveedor (especificación retrospectiva)

> **Estado:** Implementada y verificada en `dev` (endurecida en Oleadas 1, 2A, 2B y 3).

## Objetivo

Permitir cobrar o pagar varios comprobantes/cuotas de un mismo cliente o proveedor en una sola operación atómica e idempotente (`FIFO` o distribución manual), generando un único recibo `RP-XXXXXX` y permitiendo reversión controlada.

## Alcance entregado

- Migración `0019_slice14_batch_payments.sql` + `0020` (validación estricta de moneda en trigger `check_payment_allocation_invariants()`).
- Endpoint `POST /api/v1/obligations/batch-payments` con `Idempotency-Key`, bloqueo granular contra sobrepago concurrente y generación de `payment_allocations`.
- Diálogo web `BatchPaymentDialog` compartiendo `PaymentPartsEditor` y `usePaymentMethodsAndAccounts`, preservando selección ante refetch y mostrando mensaje amigable de idempotencia ante errores de red/5xx.

## Verificación

- Integración PG18: `apps/api/tests/integration/batch-payments-slice14.integration.test.ts` y carrera `Promise.all` solapada en `production-hardening-and-races.integration.test.ts`.
- E2E Playwright: `apps/web/tests/e2e/batch-payments-slice14.spec.ts`.
