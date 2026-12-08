## Promoción a Producción (`main`)

- Rama origen: `dev` o `hotfix/*` (no se aceptan otras ramas hacia `main`).

### Checklist obligatorio (`skill-workflow`)

- [ ] `lint`, `typecheck`, `test` y `build` pasan en verde en la rama origen.
- [ ] Si hay migraciones o cambios de esquema: backup verificado de la BD de producción antes de aplicar cambios.
- [ ] Confirmado que no se incluyen scripts de seed de prueba ni credenciales reales.
- [ ] Confirmación explícita del responsable para liberar a producción.
- [ ] _(Solo `hotfix/*`)_ Back-merge planificado hacia `dev` inmediatamente después del merge.

### Resumen de cambios

- **Qué cambia:**
- **Riesgos / Migraciones:**
- **Verificación ejecutada:**
