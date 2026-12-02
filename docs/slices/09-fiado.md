# Slice 09 — Fiado (crédito, cuotas y abonos parciales)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El vendedor o administrador puede vender o registrar compras al crédito («Fiado») en 1 o N cuotas con fecha de vencimiento, ver quién debe y qué venció en **Por cobrar** / **Por pagar**, y registrar cobros o pagos parciales o divididos entre varios medios de pago.

## Demo

1. **Vender al Fiado:** en el flujo `Cobrar` (Slice 5), elegir un cliente identificado (no «Sin identificar») y seleccionar **`Fiado`**:
   - Definir 2 cuotas (ej. `S/ 100.00` hoy/próxima semana y `S/ 100.00` en 15 días) sin tocar `ledger_entries` todavía (no entró plata).
2. **Abono parcial y dividido en Por cobrar:**
   - Abrir **Por cobrar** («Me deben»), ver las cuotas pendientes y las vencidas (`overdue` calculado dinámicamente por `due_date < business_date`).
   - Pulsar `[Registrar cobro]` sobre la primera cuota y abonar `S/ 60.00` en Yape y `S/ 40.00` en Efectivo (`Idempotency-Key` por pago), comprobando que la cuota pasa de `pending` → `partial` → `settled` y la caja/billetera sube en `ledger_entries`.
3. **Por pagar:** abrir **Por pagar** («Debo»), ver una compra registrada al crédito y abonarla parcialmente (`direction = 'out'`).
4. **Reversión de abono:** revertir un cobro parcial y comprobar que la cuota vuelve a `partial` / `pending` con su contra-asiento en ledger.
5. Verificar en móvil (`390×844`) y escritorio (`1280×800`).

## Depende de

Slice 05 y Slice 07 terminadas, con sus demos funcionando.

## Alcance permitido

- `packages/domain/`: cálculo/reparto exacto de cuotas en `Money`/`Decimal` (absorbiendo residuo de redondeo en la última cuota para sumar el total exacto), validación de vencimientos
- `packages/auth/`: permisos CASL para ventas al crédito, consulta de **Por cobrar** / **Por pagar** y registro de abonos
- `packages/contract/`: schemas Zod para cuotas (`payment_obligations`), abonos divididos/parciales (`payment_allocations`) y filtros de aging/estado
- `packages/copy/`: textos de «Fiado», «Por cobrar», «Por pagar», estados («Pendiente», «Abonado parcial», «Vencido», «Pagado») en español de Perú
- `apps/api/`: módulos `obligations` (receivable/payable) y extensión de `sales/collect`, `purchases` y `payments` para asignaciones N:M y actualización atómica de `payment_obligations.status` + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: habilitación completa del botón **`Fiado`** en `/cobrar` + páginas `/por-cobrar` y `/por-pagar` con acción directa de cobro/pago y vista de pagos divididos

## Fuera de alcance

- Tablas nuevas de base de datos (`payment_obligations`, `payments` y `payment_allocations` ya fueron creadas en Slice 05; aquí se usan al 100% sin columna `overdue` persistida).
- Recordatorios automáticos por WhatsApp/SMS/correo de cobranza.
- Intereses moratorios automáticos o letras de cambio bancarias.
- Exportación Excel de aging 30/60/90+ (Slice 10).

## Modelo de datos

Reutiliza íntegramente las tablas de Slices 05 y 07 con RLS activa:

- `payment_obligations` (`kind`: `'receivable' | 'payable'`, `status`: `'pending' | 'partial' | 'settled'`). **`overdue` NO se guarda en base**: se calcula en consulta comparando `due_date < business_date` (`America/Lima`).
- `payments` (`status`: `'settled' | 'reversed'`, `idempotency_key`).
- `payment_allocations` (con los triggers de invariantes: suma por pago ≤ `payments.amount` y suma por obligación ≤ `payment_obligations.expected_amount`).

## Endpoints

| Método | Ruta                               | Detalle                                                                                                                                                                             | Rol CASL                                                               |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `POST` | `/api/v1/sales/credit`             | Registra venta al **Fiado** con 1 o N cuotas en `payment_obligations` (requiere cliente identificado, no genera `payment` aún)                                                      | Admin, Cajero, Vendedor                                                |
| `GET`  | `/api/v1/obligations`              | Lista paginada por cursor (`kind=receivable\|payable`, `status`, `overdueOnly`, `counterpartyId`), calculando `paidAmount`, `remainingAmount` e `isOverdue` en servidor             | Admin, Cajero, Vendedor (solo lectura de clientes si aplica), Contador |
| `POST` | `/api/v1/obligations/:id/payments` | Registra cobro/pago parcial o dividido (uno o múltiples medios con `Idempotency-Key`), actualiza `payment_obligations.status` (`partial` / `settled`) y escribe en `ledger_entries` | Admin, Cajero, Vendedor (cobros)                                       |
| `POST` | `/api/v1/payments/:id/reverse`     | Extensión para recalcular y reabrir la `payment_obligation` asociada (`settled` → `partial` o `pending`)                                                                            | Admin                                                                  |

## Pasos

1. Agregar helper de generación de cronograma de cuotas exacto en `packages/domain` (`splitIntoInstallments(total, count)` con `Decimal`, sin perder céntimos).
2. Verificar en `apps/api` que los triggers de `payment_allocations` bloquean sobrepagos concurrentes (`SELECT ... FOR UPDATE` sobre la obligación antes de asignar).
3. Implementar endpoints de crédito, listado con `isOverdue` derivado de `America/Lima`, abonos parciales/divididos y reversión con reapertura de obligación; regenerar `spec.json` y `packages/api-client`.
4. Agregar vocabulario en `packages/copy` («Fiado», «Por cobrar», «Por pagar», nunca «cuentas por cobrar devengadas»).
5. Habilitar flujo **`Fiado`** en `/cobrar` (deshabilitado con explicación accesible si el cliente es «Sin identificar») y construir `/por-cobrar` y `/por-pagar` con `[Registrar cobro]` / `[Registrar pago]` y desglose de abonos previos.
6. Tests: unitarios de reparto sin pérdida de céntimos, Testcontainers (sobrepago concurrente rechazado, reversión reabre estado de obligación, `isOverdue` según fecha Lima, RLS 2 orgs) y Playwright móvil/escritorio.
7. Build Docker producción local y demo.

## Criterios de aceptación

- `Fiado` no impacta `ledger_entries` ni la caja hasta que entra un cobro real.
- La suma de todas las cuotas generadas siempre coincide al céntimo con `total`.
- Dos cobros concurrentes intentando cancelar la misma cuota no exceden `expected_amount`.
- `overdue` siempre se deriva dinámicamente de `due_date < business_date` (`America/Lima`).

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

- Tests unitarios, Testcontainers (incluyendo concurrencia de abonos y reversión) y Playwright móvil/escritorio en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + `spec.json` commiteado.
- Demo verificada + commit propio de Slice 09.
