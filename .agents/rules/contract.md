# Contrato Universal de Desarrollo de Software (`skill-workflow`)

> Versión del contrato: `1.0.0`

Contrato operativo y agnóstico al stack para gobernar cualquier proyecto de software trabajado por personas y agentes de IA (Antigravity, Claude Code, OpenCode, Cursor, etc.).

Su objetivo es garantizar **trazabilidad, estabilidad en producción, aislamiento de datos y alineación explícita** antes de modificar cualquier código.

---

## 1. Arquitectura en 2 capas

Este contrato separa las reglas invariantes de la configuración particular de cada repositorio:

1. **Capa A — Núcleo Universal (`CONTRACT.md` / regla global `always_on`):** reglas obligatorias de verificación Git/GitHub, ramas, triage de cambios, registro, planificación previa y aislamiento de entornos/bases de datos. **No cambia entre proyectos.**
2. **Capa B — Perfil del Proyecto (`AGENTS.md` en la raíz del repo):** archivo breve donde cada repositorio declara sus comandos de verificación (`lint`, `typecheck`, `test`, `build`), ruta del registro de cambios y configuración concreta de bases de datos/entornos (o `N/A` si no aplica).

Si un repositorio ajeno especifica explícitamente otra convención de ramas en su `AGENTS.md` local, ese perfil local prevalece sobre la regla global.

---

## 2. Verificación obligatoria de actualizaciones, Git y GitHub (antes de editar)

Antes de modificar cualquier archivo en un proyecto:

1. **Verificación de actualizaciones (`skill-workflow`):**
   - Si el hook `SessionStart` o el estado local indica que existe una versión más nueva de `skill-workflow` (en tu instalación global o en GitHub), **avisa al usuario al inicio de la sesión y pregunta explícitamente si desea actualizar antes de continuar**.
   - **Nunca** actualices ni sobrescribas archivos del contrato en silencio sin permiso del usuario.
2. **Estado de Git (`git rev-parse --is-inside-work-tree`):**
   - Si la carpeta **no** tiene Git iniciado todavía, avisa al usuario y pregunta si desea inicializar el repositorio (`main` + `dev`) antes de empezar o continuar en local sin Git por ahora.
   - Si Git ya está iniciado, comprueba si existe al menos un commit y verifica la rama activa (`git branch --show-current`).
3. **Estado de remoto en GitHub (`git remote get-url origin`):**
   - Comprueba si existe remoto `origin` y si apunta a GitHub.
   - Si falta el remoto, emite un aviso no bloqueante con los comandos sugeridos (`gh repo create ...` o `git remote add origin <url>`).
   - **Regla de seguridad:** nunca crees repositorios en GitHub ni ejecutes `git push` sin confirmación explícita del usuario.
4. **Modo guía Git/PR opcional (`gitGuide`):**
   - Por defecto está **apagado** (`gitGuide: false` en `.agents/skill-workflow.json`), y puede activarse o apagarse por proyecto con `swf guide on` / `swf guide off`.
   - Cuando está activo, al cerrar cambios o cuando corresponda hacer commit, push o PR, el agente entrega la recomendación de commit, los comandos exactos para la rama actual y el contenido/pasos de PR (consola `gh` y web de GitHub) sin ejecutar commit ni push automáticamente.
   - El usuario siempre puede consultar la ayuda manualmente en cualquier momento con `swf guide`.

---

## 3. Política de ramas (`main`, `dev` y `hotfix/*`)

| Rama | Rol | Regla |
|---|---|---|
| `main` | **Producción** | **Prohibido** desarrollar o hacer commits directos. Solo recibe código validado mediante merge/PR controlado desde `dev` o `hotfix/*`. |
| `dev` | **Desarrollo** | Toda modificación habitual (pequeña o grande) se realiza aquí (o en sub-ramas cortas `feat/...`, `fix/...` creadas desde `dev` y fusionadas en `dev`). |
| `hotfix/*` | **Emergencia en producción** | Solo cuando `main` falla en producción y `dev` tiene trabajo incompleto que no puede liberarse aún. |

### Verificación de rama antes de editar
1. Comprobar la rama activa (`git branch --show-current`).
2. Si estás en `main` (o `master`), cambiar a `dev` (`git switch dev`) antes de editar. Si `dev` no existe aún en un repo propio con commits, crearla desde `main` (`git switch -c dev`).
3. **Nunca** ejecutar `git commit` directo sobre `main` ni `force-push` sobre `main`.

### Checklist de promoción (`dev` → `main`)
1. Todas las pruebas, linter, typecheck y build pasan en verde en `dev`.
2. Backup verificado de la base de datos de producción (si hay migraciones o cambios de esquema).
3. Confirmación explícita del responsable del proyecto para liberar a producción.
4. Merge o Pull Request de `dev` hacia `main` (sin `force-push`).
5. Aplicación de migraciones versionadas en producción (nunca seeds de prueba).

### Flujo de emergencia (`hotfix/*` → `main` → `dev`)
1. Crear `hotfix/<nombre>` desde `main` (`git switch main && git switch -c hotfix/<nombre>`).
2. Aplicar el arreglo mínimo, pasar verificaciones completas y abrir PR/merge controlado hacia `main` tras confirmación explícita.
3. **Back-merge obligatorio a `dev`:** fusionar `main` (o `hotfix/<nombre>`) de vuelta en `dev` inmediatamente para no perder el parche en desarrollo.

---

## 4. Triage obligatorio antes de editar

Antes de modificar cualquier archivo, todo cambio debe clasificarse en exactamente una de estas dos categorías:

| Criterio | Micro-cambio (pequeñísimo) | Cambio significativo |
|---|---|---|
| **Alcance** | Typos, textos/copy, etiquetas de UI, ajustes visuales menores, documentación (`README`, comentarios) o fix trivial de un test aislado en **1–2 archivos**. | Lógica de negocio, nuevas funcionalidades, endpoints/contratos, permisos/seguridad, esquema/BD, dependencias/lockfiles, `Dockerfile`, CI/CD, variables de entorno/secretos o **más de 2 archivos**. |
| **Impacto en datos / contratos** | **Cero** impacto en esquema de BD, migraciones, API pública, cálculos críticos, autenticación ni infraestructura. | Cualquier impacto (directo o indirecto) en BD, contratos, flujos críticos, seguridad o infraestructura. |
| **Flujo requerido** | Protocolo de Micro-cambios (Sección 5). | Protocolo de Cambios significativos (Sección 6). |

> **Regla ante la duda:** Si no es 100% evidente que se trata de un micro-cambio, **se clasifica automáticamente como cambio significativo**.

---

## 5. Protocolo de Micro-cambios

1. Verificar que la rama actual sea `dev` (o sub-rama de `dev`), nunca `main`.
2. Aplicar el cambio mínimo necesario sin refactorizar código no relacionado.
3. Ejecutar la verificación mínima aplicable (lint / typecheck / test afectado).
4. **Registrar obligatoriamente** el cambio en `docs/registro-cambios.md` (y en memoria persistente como Engram si aplica) indicando:
   - Fecha y hora
   - **Rama / Referencia** (ej. `dev` o `feat/copy-login` — **no** intentes poner el `<hash>` del commit actual dentro del mismo commit porque al editar el archivo cambia el SHA)
   - **Qué se pidió implementar** (intención solicitada)
   - **Qué se hizo realmente** (cambio concreto y verificación ejecutada)
   - Archivos modificados

---

## 6. Protocolo de Cambios significativos

> **Regla dura:** Queda **prohibido editar código o archivos de configuración operativa antes de recibir confirmación explícita del plan**.

El flujo obligatorio es secuencial:

1. **Investigación en solo lectura:** revisar código existente, esquema, contratos, dependencias y pruebas para entender el impacto real.
2. **Alineación mediante preguntas:** formular **todas** las preguntas necesarias al usuario hasta eliminar ambigüedades funcionales, técnicas, de alcance o de datos.
3. **Entrega de plan completo:** presentar un plan escrito que incluya:
   - Objetivo y alcance exacto (qué entra y qué queda fuera).
   - Archivos a crear o modificar.
   - Impacto en base de datos / migraciones y compatibilidad hacia atrás.
   - Riesgos detectados y criterios de aceptación.
   - Comandos de verificación que se ejecutarán al finalizar.
4. **Esperar confirmación explícita** del usuario para iniciar la implementación.
5. **Implementación en `dev`:** ejecutar el plan aprobado respetando la rama `dev` y las reglas de calidad del repositorio.
6. **Verificación completa:** ejecutar lint, typecheck, tests unitarios/integración/E2E y build antes de dar por cerrada la tarea.
7. **Cierre y trazabilidad:** preparar commit/PR en `dev`, actualizar documentación o changelog si corresponde (y Engram si aplica) y entregar un resumen final con qué cambió, qué comandos pasaron y si quedan migraciones o pasos manuales pendientes.

---

## 7. Aislamiento de entornos, bases de datos y secretos

> **Aplica cuando el proyecto gestiona persistencia, servicios externos o variables de entorno.** Si el proyecto es una librería, CLI puro o frontend estático sin BD, declarar `N/A` en `AGENTS.md`.

1. **Bases de datos independientes:** `dev` y `prod` nunca comparten instancia, esquema ni volumen de datos.
2. **Credenciales y secretos aislados:**
   - Usar archivos/gestores distintos (`.env.example` / `.env` local para `dev`; `.env.prod.example` y secretos reales solo en el gestor seguro de `prod`).
   - **Nunca** versionar archivos `.env` reales con credenciales, ni hardcodear tokens/claves, ni imprimir secretos o datos personales (PII) en logs. Verificar `.gitignore` antes de commitear archivos nuevos.
3. **Prohibición de datos de prueba en producción:**
   - **Nunca** ejecutar scripts de seed ni datos ficticios contra producción.
   - Todo script de seed de desarrollo debe abortar explícitamente si el entorno es producción (`NODE_ENV`, `APP_ENV`, `ENVIRONMENT` o `RAILS_ENV` igual a `production`/`prod`) y exigir una confirmación explícita (por ejemplo `ALLOW_DESTRUCTIVE_SEED=true`) cuando haga operaciones destructivas.
4. **Migraciones seguras en producción:**
   - Prohibido ejecutar resets destructivos (`DROP SCHEMA`, `push --force`, `reset`) en producción.
   - Solo se aplican migraciones versionadas tras realizar un respaldo previo (`pg_dump` / snapshot).
5. **Pruebas automatizadas aisladas:** las suites de integración y E2E deben correr exclusivamente contra contenedores efímeros o contra la base `dev` local, jamás contra `prod`.
