# Gestion Comercial

Sistema de gestión comercial y pagos para MYPE (Perú): ventas y compras (cabecera del comprobante), cobros en múltiples modalidades, caja y bancos, cuentas por cobrar/pagar («fiado») y reportes gerenciales.

La entrega sigue un plan **vertical por slices**: primero se construye y valida la **Fase Web** completa (Slices 00 a 11) en local con calidad _production-ready_, luego se realiza la salida a producción web y posteriormente se desarrolla la **App Móvil** (Slice 12).

## Prerrequisitos locales

- **Node.js:** `24 LTS` (ver `.nvmrc`)
- **pnpm:** `12.x`
- **Docker Desktop:** activo con soporte para **PostgreSQL 18** (`postgres:18`)

## Documentación de arquitectura

- Referencia compartida y fuente de autoridad: [`docs/architecture.md`](docs/architecture.md)
- Especificaciones autocontenidas por slice: [`docs/slices/`](docs/slices/)

## Usuarios de prueba (entorno local)

- `admin@elsol.pe` / `Admin1234!` (Administrador — Bodega El Sol S.A.C., RUC `20100070970`)
- `cajero@elsol.pe` / `Cajero1234!` (Cajero — Bodega El Sol S.A.C., solo cajas físicas)
- `contador@elsol.pe` / `Contador1234!` (Contador — Bodega El Sol S.A.C., solo lectura en Configuración y Movimientos)
- `vendedor@elsol.pe` / `Vendedor1234!` (Vendedor — Bodega El Sol S.A.C.)
- `admin@laluna.pe` / `Admin1234!` (Administrador — Comercial La Luna E.I.R.L., RUC `20100128056`)

## Índice de slices (Fase Web)

| #   | Slice                          | Especificación                                                                     | Depende de | Estado     |
| --- | ------------------------------ | ---------------------------------------------------------------------------------- | ---------- | ---------- |
| 00  | Esqueleto caminante            | [`00-esqueleto-caminante.md`](docs/slices/00-esqueleto-caminante.md)               | —          | Completada |
| 01  | Series y correlativos          | [`01-series-y-correlativos.md`](docs/slices/01-series-y-correlativos.md)           | 00         | Completada |
| 02  | Cuentas y movimientos          | [`02-cuentas-y-movimientos.md`](docs/slices/02-cuentas-y-movimientos.md)           | 00         | Completada |
| 03  | Clientes y proveedores         | [`03-clientes-y-proveedores.md`](docs/slices/03-clientes-y-proveedores.md)         | 00         | Completada |
| 04  | Registrar una venta            | [`04-registrar-una-venta.md`](docs/slices/04-registrar-una-venta.md)               | 01, 03     | Completada |
| 05  | Cobrar una venta               | [`05-cobrar-una-venta.md`](docs/slices/05-cobrar-una-venta.md)                     | 02, 04     | Pendiente  |
| 06  | Cerrar caja                    | [`06-cerrar-caja.md`](docs/slices/06-cerrar-caja.md)                               | 05         | Pendiente  |
| 07  | Registrar una compra y pagarla | [`07-registrar-compra-y-pagarla.md`](docs/slices/07-registrar-compra-y-pagarla.md) | 03, 05     | Pendiente  |
| 08  | Resumen del día                | [`08-resumen-del-dia.md`](docs/slices/08-resumen-del-dia.md)                       | 05, 06     | Pendiente  |
| 09  | Fiado                          | [`09-fiado.md`](docs/slices/09-fiado.md)                                           | 05, 07     | Pendiente  |
| 10  | Reportes                       | [`10-reportes.md`](docs/slices/10-reportes.md)                                     | 08, 09     | Pendiente  |
| 11  | Asistente de primera vez       | [`11-asistente-primera-vez.md`](docs/slices/11-asistente-primera-vez.md)           | 01, 02, 05 | Pendiente  |

_(Posterior a Slice 11: Salida a Producción Web → Slice 12 App Móvil → Slice 13 Emisión CPE SUNAT e ítems.)_

## Reglas de trabajo vertical

1. **Una slice a la vez**, en orden secuencial respetando dependencias.
2. **Cada slice atraviesa todas las capas** (`domain` → `db` + RLS → `contract` + `api` + OpenAPI + `api-client` → `copy` + `web`).
3. **Definición de terminado (_production-ready_ local):** tests unitarios, integración con Postgres 18 (Testcontainers + RLS multi-org), E2E Playwright (móvil y escritorio), `biome check`, `tsc --noEmit`, `turbo build`, build Docker de producción local, demo ejecutable y commit atómico propio.
4. Si para completar una slice se requiere tocar algo listado en «Fuera de alcance», se detiene y se reporta antes de modificarlo.
