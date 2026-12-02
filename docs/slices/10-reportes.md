# Slice 10 — Reportes (tarjetas fijas + PDF + Excel)

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

El administrador o el contador puede abrir los reportes predefinidos desde una grilla de tarjetas en lenguaje llano, filtrar por atajos rápidos de fecha (`Hoy`, `Ayer`, `Este mes`, `Mes pasado` o rango) y verlos en pantalla o descargarlos en **PDF** o **Excel**, con exportaciones pesadas encoladas en segundo plano sin colgar la web.

## Demo

1. Iniciar sesión como **Administrador** o **Contador** y entrar a **Reportes**:
   - Ver la grilla de tarjetas fijas con nombres en lenguaje llano y botones `[Ver]`, `[PDF]` / `[Excel]` según cada reporte.
2. Probar vistas y descargas reales:
   - **Caja de hoy** → ver en pantalla y descargar **PDF** generado en servidor (`@react-pdf/renderer`).
   - **Lo que me deben** / **Lo que debo** → ver aging `30/60/90+` días y descargar **Excel** (`exceljs`).
   - **Ventas del mes**, **Compras del mes**, **Flujo de efectivo por cuenta** → ver y descargar **Excel**.
   - **IGV del mes**, **Pago a cuenta de Renta RMT** (usando tope en UIT desde `legal_thresholds`) y **Estado de resultados simplificado** → ver y descargar **PDF**.
3. Probar exportación asíncrona con `pg-boss` (sin Redis) verificando estado «Preparando archivo…» → descarga lista.
4. Verificar que **Vendedor** no tiene acceso (`403` en API, enlace oculto en UI) y que **Contador** ve y exporta todo sin poder editar nada.
5. Verificar en móvil (`390×844`) y escritorio (`1280×800`).

## Depende de

Slice 08 y Slice 09 terminadas, con sus demos funcionando.

## Alcance permitido

- `packages/domain/`: cálculos puros de aging (`0-30`, `31-60`, `61-90`, `90+` días), IGV neto (`igv_ventas - igv_compras_validas`), pago a cuenta RMT en `Decimal` (paramétrico por tasa/tope UIT), tests Vitest
- `packages/db/`: soporte de tablas internas de `pg-boss` (en su esquema dedicado) + verificación/seed de valor **UIT vigente** en `legal_thresholds` si aplica
- `packages/auth/`: permisos CASL de lectura y exportación para `Administrador` y `Contador`
- `packages/contract/`: schemas Zod para parámetros de reportes (atajos/rango de fechas), respuestas JSON de vista en pantalla y estado de jobs de exportación
- `packages/copy/`: nombres y preguntas de tarjetas de reportes en español de Perú, asegurando cero términos prohibidos
- `apps/api/`: módulo `reports`, worker `pg-boss@12.40.0`, generador PDF (`@react-pdf/renderer@4.9.2`) y **adaptador propio encapsulando `exceljs@4.4.0`** (aislando la librería por riesgo de mantenimiento) + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: páginas `/reportes` y `/reportes/[slug]` con atajos de fecha (`Hoy`, `Ayer`, `Este mes`, `Mes pasado`)

## Fuera de alcance

- Constructor libre de reportes o filtros de 20 columnas.
- Registros electrónicos oficiales SLE-PLE (14.1 Ventas / 8.1 Compras) — requieren detalle por ítem (Slice 13).
- Redis (el encolado usa `pg-boss` sobre PostgreSQL 18).
- Almacenamiento en S3/R2 en la nube (en fase local los artefactos generados se sirven desde almacenamiento temporal local o streaming controlado por org con limpieza).

## Modelo de datos

No crea tablas de negocio nuevas; consulta con RLS activa `cash_sessions`, `ledger_entries`, `accounts`, `payment_obligations`, `payment_allocations`, `sales`, `purchases`, `counterparties` y `legal_thresholds`.

- **Nota normativa:** confirmar el valor de la **UIT vigente** y los topes de RMT aplicables antes de codificar el reporte _Pago a cuenta de Renta_.
- `pg-boss` gestiona su propio esquema en PostgreSQL 18; todo job de exportación guarda `organizationId` en su payload y vuelve a validar sesión + pertenencia a la organización antes de entregar el archivo descargable.

## Endpoints

| Método | Ruta                                   | Detalle                                                                                                                                                                                                                 | Rol CASL        |
| ------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `GET`  | `/api/v1/reports/:reportType`          | Devuelve datos estructurados del reporte (`cash-today`, `cash-flow`, `receivables-aging`, `payables-aging`, `sales-period`, `purchases-period`, `igv-monthly`, `rent-advance`, `income-statement`) para rango de fechas | Admin, Contador |
| `POST` | `/api/v1/reports/:reportType/export`   | Inicia exportación `pdf` o `xlsx`; si es liviano devuelve directo o crea job en `pg-boss` retornando `{ jobId }`                                                                                                        | Admin, Contador |
| `GET`  | `/api/v1/reports/jobs/:jobId`          | Consulta estado (`queued` / `processing` / `completed` / `failed`) verificado por `organizationId`                                                                                                                      | Admin, Contador |
| `GET`  | `/api/v1/reports/jobs/:jobId/download` | Descarga el PDF o XLSX generado validando propiedad de `organizationId`                                                                                                                                                 | Admin, Contador |

## Pasos

1. Confirmar el valor de la **UIT vigente** e incorporarlo en `legal_thresholds` (seed/migración si falta).
2. Implementar cálculos puros de reportes en `packages/domain` (`Decimal`, sin aritmética JS) + tests unitarios.
3. Configurar `pg-boss@12.40.0` en `apps/api`, implementar generadores PDF (`@react-pdf/renderer`) y el **adaptador encapsulado** sobre `exceljs@4.4.0` (ningún servicio de reporte importa `exceljs` directamente).
4. Exponer endpoints REST, verificar aislamiento por `organizationId` en descarga de jobs y regenerar `spec.json` + `packages/api-client`.
5. Actualizar `packages/copy` (asegurando que ningún reporte muestre códigos SUNAT crudos ni nombres de columnas internas en la UI ni en los archivos exportados).
6. Construir `/reportes` en `apps/web` con tarjetas fijas, selector simple (`Hoy` · `Ayer` · `Este mes` · `Mes pasado`) y descarga PDF/Excel.
7. Tests: unitarios de fórmulas, Testcontainers (exactitud numérica de cada reporte + aislamiento de jobs entre 2 orgs + permisos de Contador vs Vendedor), Playwright móvil/escritorio verificando descarga no vacía.
8. Build Docker producción local y demo.

## Criterios de aceptación

- Los 9 reportes definidos en `docs/architecture.md` funcionan en pantalla y exportan en su formato correspondiente (PDF o Excel válido).
- `exceljs` está encapsulado detrás de una única interfaz/función en `apps/api`.
- Ningún reporte expone códigos `01`/`03`/`008` sin traducir ni nombres de columnas de DB.
- Un usuario de la Organización B no puede descargar un `jobId` generado por la Organización A.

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
- Demo verificada + commit propio de Slice 10.
