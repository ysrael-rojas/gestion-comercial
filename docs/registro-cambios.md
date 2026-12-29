# Registro de cambios menores

Log auditable de micro-cambios ejecutados en `dev` bajo el **Contrato Universal de Desarrollo (`skill-workflow`)**.

> Nota: usa la rama o referencia legible (ej. `dev` o `feat/copy-login`). No intentes incluir el hash del commit actual dentro del mismo commit.

| Fecha            | Rama / Referencia | Qué se pidió implementar                                                       | Qué se hizo realmente                                                                                                                                                    | Archivos modificados                                                        |
| ---------------- | ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| YYYY-MM-DD HH:mm | `dev`             | `<solicitud original>`                                                         | `<cambio aplicado y verificación>`                                                                                                                                       | `<ruta/archivo>`                                                            |
| 2026-12-19 13:35 | `dev`             | Actualizar documentación y preparar sincronización/promoción de `dev` a `main` | Se actualizó `README.md` con Slices 12–14, se corrigió formato Biome en `.github/PULL_REQUEST_TEMPLATE.md` y se verificó `lint`/`typecheck`/`test`/`build` en `dev`      | `README.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `docs/registro-cambios.md` |
| 2026-12-29 07:55 | `dev`             | Corregir los 2 fallos de CI tras `swf update` y prevenir que vuelva a ocurrir  | Se excluyeron `.github/PULL_REQUEST_TEMPLATE.md` y `.github/workflows/protect-main-source.yml` en `biome.json` (manteniendo `ci.yml` bajo Biome) y se verificó con Biome | `biome.json`, `docs/registro-cambios.md`                                    |
