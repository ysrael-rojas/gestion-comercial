# Slice 11 — Asistente de primera vez y cierre de Configuración

> Autoridad: `docs/architecture.md`. Si este archivo y aquel discrepan, gana `docs/architecture.md`.
> Regla de conducta: si para terminar hay que tocar algo de «Fuera de alcance», **detenerse y reportar**; no modificarlo sin aprobación.

## Objetivo de usuario

Un negocio nuevo puede instalar el sistema sobre una base vacía, completar el asistente guiado de 5 pasos (empresa, caja, comprobantes, formas de pago y equipo), gestionar usuarios y perfiles en lenguaje llano y quedar listo para cobrar sin tocar la base de datos ni ver errores técnicos si falta algún requisito.

## Demo

1. Arrancar con una base migrada y el primer usuario administrador (con `organizations.is_setup_complete = false`):
   - Al iniciar sesión, la web muestra automáticamente el **Asistente de primera vez** en lugar del panel.
   - Completar los 5 pasos reutilizando las pantallas construidas en Slices 1, 2 y 5:
     - **Paso 1 — Mi empresa:** razón social, RUC (mod-11), régimen tributario.
     - **Paso 2 — Tu caja:** nombre de caja y monto de apertura (`CashBoxSetupStep`, Slice 2).
     - **Paso 3 — Tus comprobantes:** _«¿Los numeras tú o vienen numerados de otro sistema?»_, serie y último número usado (`VoucherSeriesSetupStep`, Slice 1).
     - **Paso 4 — Cómo cobras:** formas de pago activas y su orden (`PaymentMethodsSetupStep`, Slice 5).
     - **Paso 5 — Quién entra:** crear usuario Vendedor (o Cajero / Contador) eligiendo solo el nombre de perfil (sin matriz de permisos).
   - Ver `✓ Listo. [Ir a cobrar]`, comprobando que `is_setup_complete` pasa a `true`.
2. Entrar a **Configuración → Usuarios y perfiles** para dar de alta, desactivar o cambiar perfil de un usuario y verificar registro en `config_audit_log`.
3. Simular ausencia de caja abierta/creada al intentar cobrar → comprobar aviso amable con acción directa: _«Te falta crear tu caja para poder cobrar. [Crear caja]»_.
4. Ejecutar E2E completo de punta a punta en móvil (`390×844`) y escritorio (`1280×800`): asistente → venta + cobro → cierre de caja → resumen del día → reporte.

## Depende de

Slices 01, 02 y 05 terminadas (componentes de Pasos 2, 3 y 4 disponibles) y Fase Web operativa hasta Slice 10.

## Alcance permitido

- `packages/auth/`: gestión de membresía y roles de usuario sobre Better Auth (`admin`, `cashier`, `seller`, `accountant`) sin matriz configurable
- `packages/contract/`: schemas Zod para usuarios/perfiles y orquestación del asistente (`setup/status`, `setup/complete`)
- `packages/copy/`: textos del Asistente de 5 pasos, Usuarios y perfiles, y mensajes de bloqueo amable en español de Perú
- `apps/api/`: módulos `config/users` y `setup` (`is_setup_complete`, validación integral de requisitos mínimos antes de completar) + `spec.json`
- `packages/api-client/`: regenerado por Turbo
- `apps/web/`: `/asistente` (encadenado de 5 pasos + guardia global en layout cuando `is_setup_complete === false`), `/configuracion/usuarios`, y estados guiados cuando falte caja/serie antes de cobrar

## Fuera de alcance

- Pantalla configurable de matriz de permisos por recurso (los 4 roles son fijos con nombre propio).
- Carga masiva o importador CSV de datos históricos.
- Despliegue a servidor remoto de producción (se ejecuta en la etapa posterior de Salida a Producción Web).
- App móvil (`apps/mobile`, Slice 12) y CPE/ítems (Slice 13).

## Modelo de datos

No crea tablas nuevas. Utiliza:

- `organizations.is_setup_complete` (Slice 00)
- `user`, `member`, `invitation` de Better Auth (Slice 00)
- `voucher_series`, `config_audit_log` (Slice 01)
- `accounts` (Slice 02)
- `payment_method_configs` (Slice 05)

## Endpoints

| Método  | Ruta                       | Detalle                                                                                                                                                                                                   | Rol CASL                  |
| ------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `GET`   | `/api/v1/setup/status`     | Devuelve `isSetupComplete` y estado de cada uno de los 5 pasos (empresa, caja, serie, formas de pago, usuarios)                                                                                           | Todos (autenticado)       |
| `POST`  | `/api/v1/setup/complete`   | Verifica que existe empresa válida, al menos una caja activa, al menos una serie configurada y formas de pago habilitadas; marca `organizations.is_setup_complete = true` y escribe en `config_audit_log` | Admin                     |
| `GET`   | `/api/v1/config/users`     | Lista miembros de la organización con su perfil legible (`Administrador`, `Cajero`, `Vendedor`, `Contador`) y estado                                                                                      | Admin, Contador (lectura) |
| `POST`  | `/api/v1/config/users`     | Crea usuario y membresía en Better Auth con uno de los 4 perfiles + auditoría                                                                                                                             | Admin                     |
| `PATCH` | `/api/v1/config/users/:id` | Cambia perfil o desactiva acceso (nunca elimina historial) + auditoría                                                                                                                                    | Admin                     |

## Pasos

1. Implementar en `apps/api` el módulo `config/users` sobre Better Auth (`member` + `user`) y el módulo `setup` (`status` + `complete`), actualizando `spec.json` y `packages/api-client`.
2. Completar `packages/copy` con los textos del asistente de 5 pasos, perfiles en lenguaje llano y bloqueos amables accionables.
3. Construir `/configuracion/usuarios` (completando las **6 páginas cerradas** del módulo de configuración: Mi empresa, Cajas y bancos, Formas de pago, Usuarios y perfiles, Comprobantes, Impuestos y límites).
4. Construir `/asistente` encadenando los 5 pasos reutilizando las pantallas/componentes de Slices 1, 2 y 5 (sin duplicar lógica ni formularios paralelos), y agregar redirección automática al asistente mientras `is_setup_complete === false` (para Admin) o mensaje de espera amable si entra un usuario no Admin antes de completarlo.
5. Verificar en toda la app web que si falta caja o serie se muestra bloqueo guiado con enlace directo («[Crear caja]») y nunca un error técnico.
6. Tests: Testcontainers (flujo completo de alta de org sin setup → completar pasos → alta de vendedor → validación de permisos del vendedor recién creado → RLS 2 orgs) y E2E Playwright completo de punta a punta en móvil y escritorio.
7. Build Docker producción local y demo final de la Fase Web.

## Criterios de aceptación

- Una organización nueva con `is_setup_complete = false` no puede acceder al flujo operativo hasta completar el asistente, y ningún paso crea caminos paralelos de datos.
- El módulo de Configuración contiene exactamente las 6 páginas definidas en `docs/architecture.md`.
- Dar de alta un usuario pide solo datos básicos y elegir 1 de los 4 perfiles con nombre propio, sin matriz técnica de permisos.
- La prueba E2E completa (asistente → cobrar → cerrar caja → resumen → reporte) pasa en verde en viewport móvil y escritorio.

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

- Tests unitarios, Testcontainers y E2E Playwright completo (móvil + escritorio) en verde.
- `biome check`, `tsc --noEmit`, `turbo build` y build Docker producción local en verde.
- `packages/copy` actualizado + `spec.json` commiteado.
- Demo verificada + commit propio de Slice 11 (cierre completo de la Fase Web antes de Salida a Producción y Slice 12 Móvil).
