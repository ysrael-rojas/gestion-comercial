# Arquitectura: sistema de gestión de pagos para MYPE (Perú)

App web y móvil para registrar compras y ventas (cabecera del comprobante), gestionar pagos en múltiples modalidades, controlar caja y bancos, y emitir reportes. Este documento fija el stack, el modelo de datos y el orden de construcción. Es el insumo para empezar a escribir código sin volver a discutir las bases.

**Lector esperado:** quien construye y quien revisa. Los nombres de tablas, columnas, tipos y enums están en inglés porque van directo al código; los términos tributarios (boleta, detracción, arqueo, RUC) quedan en español porque son nombres propios del dominio SUNAT.

---

## Decisiones cerradas

No se reabren sin razón nueva. Cada una tiene el motivo que la justifica.

| #   | Área                     | Decisión                                                                                                                            | Motivo                                                                                                                                        |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Tenancy                  | Una sola MYPE ahora, con `organization_id` en todas las tablas desde el día 1                                                       | Retrofitar multi-tenancy sobre un esquema poblado es reescribir el acceso a datos                                                             |
| 2   | SUNAT                    | No se emiten CPE ahora; columnas reservadas y en `NULL`                                                                             | Evita una migración destructiva cuando llegue la fase de emisión                                                                              |
| 3   | Contrato API             | REST + OpenAPI 3.1 + cliente generado con `@hey-api/openapi-ts`                                                                     | Funciona igual para web y móvil; sobrevive a consumidores futuros (contador, ERP)                                                             |
| 4   | Móvil                    | Expo + React Native, en fase posterior a la web                                                                                     | El contrato API debe estabilizarse primero; el API nace mobile-ready igual                                                                    |
| 5   | Auth                     | Better Auth montado en `apps/api`, no en Next                                                                                       | Una sola fuente de verdad: web usa cookie, móvil usa Bearer                                                                                   |
| 6   | Dinero                   | `numeric` + `decimal.js`. Nunca `float`                                                                                             | Errores de redondeo en plata son irreversibles y difíciles de detectar                                                                        |
| 7   | Saldos                   | Ledger append-only; el saldo se deriva                                                                                              | Un contador mutable (`balance += x`) se desincroniza y no es auditable                                                                        |
| 8   | Pagos                    | Divididos desde el día 1 (N pagos por comprobante)                                                                                  | Detracciones SPOT, anticipos y cuotas con letra son reales en Perú                                                                            |
| 9   | Acceso a datos           | Sólo `apps/api` importa `packages/db`                                                                                               | Con tres clientes, dos caminos a la base duplican reglas de negocio                                                                           |
| 10  | Correcciones             | Reversión, nunca `UPDATE`/`DELETE` del registro original                                                                            | Exigencia de auditoría y de los libros SUNAT                                                                                                  |
| 11  | Usuarios                 | Administrador y vendedor **no contadores**. La interfaz nunca expone jerga contable                                                 | Un usuario que no entiende la pantalla inventa datos o no la usa                                                                              |
| 12  | Modelo vs. superficie    | El esquema se mantiene contable y riguroso; se simplifica **solo** lo que se muestra                                                | Simplificar el esquema para facilitar la UI rompe SUNAT y la auditoría                                                                        |
| 13  | Ingreso de importes      | El usuario tipea el **total**. Valor de venta e IGV se derivan                                                                      | Un vendedor sabe que cobró S/ 118; no sabe que el valor de venta es S/ 100                                                                    |
| 14  | Vocabulario              | Glosario único y centralizado; ningún término se improvisa por pantalla                                                             | Si cada pantalla traduce distinto, el usuario aprende dos idiomas                                                                             |
| 15  | Reportes                 | Tarjetas fijas predefinidas, sin constructor de reportes                                                                            | Nadie que no sea contador configura filtros de 20 campos                                                                                      |
| 16  | Régimen tributario       | **MYPE Tributario**: IGV 18%, boletas y facturas, IGV de compras es crédito fiscal                                                  | Confirma la decisión 13; en NRUS no habría IGV y el flujo central cambiaba                                                                    |
| 17  | Configuración            | Seis páginas con nombre propio, no una lista plana de ajustes                                                                       | Un administrador no contador no navega 40 interruptores                                                                                       |
| 18  | Valores legales          | Tasa de IGV y umbrales con períodos de vigencia, y cada comprobante guarda su propia tasa                                           | Un valor mutable reescribe en silencio toda la historia cuando la ley cambia                                                                  |
| 19  | Tabla de ajustes         | Tablas tipadas por área. **Nada** de `settings(key, value jsonb)` genérico                                                          | Pierde tipado, validación y capacidad de migrar                                                                                               |
| 20  | Primera vez              | Asistente guiado de 5 pasos, incluido el de numeración de comprobantes                                                              | Sin una caja creada el sistema no puede registrar ningún cobro, y sin saber el último número usado se puede chocar con la numeración anterior |
| 21  | Cambios de configuración | Todo cambio auditado en `config_audit_log`, con motivo obligatorio en los críticos y acción `Deshacer`                              | Un usuario no contador va a configurar mal alguna vez; sin historial nadie sabe qué pasó                                                      |
| 22  | Numeración               | Dos modos por serie: `auto` (el sistema numera) y `manual` (el usuario carga el número que el comprobante ya tiene)                 | Los comprobantes pueden venir numerados de otro sistema                                                                                       |
| 23  | Series                   | Cada serie tiene período de vigencia y las cerradas siguen aceptando documentos atrasados                                           | El usuario trabajó unos meses con una numeración y después cambió de sistema                                                                  |
| 24  | Compras                  | Entrada libre con validación fuerte. Sin lista de series configurada                                                                | La serie de compra es del proveedor; restringirla bloquearía facturas legítimas de proveedores nuevos                                         |
| 25  | Unicidad en compras      | `UNIQUE` incluye `supplier_id`                                                                                                      | Dos proveedores pueden usar la misma serie y número sin que sea un error                                                                      |
| 26  | Estado SUNAT             | `sunat_status` editable desde la Slice 4, no reservado                                                                              | Los históricos **sí fueron emitidos a SUNAT** y traen estado real                                                                             |
| 27  | Huecos                   | Se avisan, nunca se bloquean. Con opción de comprobante anulado de relleno                                                          | Al migrar historial faltan comprobantes legítimamente                                                                                         |
| 28  | Historial                | Carga manual, sin importador CSV                                                                                                    | Son decenas de comprobantes, no miles                                                                                                         |
| 29  | Entrega                  | **Vertical por slices**, no por capas horizontales. Cada slice atraviesa base, API, contrato y UI y termina con una demo ejecutable | Por capas no hay nada usable hasta el final y el usuario no puede validar nada en el camino                                                   |
| 30  | Numeración inicial       | El **administrador ingresa** las series y el último correlativo usado en Configuración → Comprobantes                               | Es un dato del negocio, no del desarrollador. Hardcodearlo en el seed obligaría a tocar código por cada empresa                               |
| 31  | Próximo correlativo      | Regla única: `próximo = last_used_correlativo + 1`                                                                                  | Un solo campo con una sola regla elimina el off-by-one de tener `first`, `last` y `current` por separado                                      |
| 32  | Plan para agentes        | Un archivo por slice en `docs/slices/`, con alcance permitido y fuera de alcance explícitos                                         | Un documento de más de 1300 líneas como contexto de una tarea acotada difumina el alcance                                                     |
| 33  | Puente Zod ↔ Nest        | **Fuera `nestjs-zod` y `@anatine/zod-nestjs`.** Entran `zod-openapi` y un `ZodValidationPipe` propio                                | Sus `peerDependencies` declaran soporte solo hasta NestJS 11, y no hay prerelease que lo corrija                                              |
| 34  | TypeScript               | **6.0.3**, no 7.0.2 aunque sea `latest`                                                                                             | `@nestjs/swagger` declara `^6.0.0`, que excluye 7. Subir queda diferido hasta que declare `^7`                                                |
| 35  | PostgreSQL               | **18**, no 17 como decía el plan ni 19 que ya salió                                                                                 | 18 lleva un año de point releases; 19.0 es demasiado nuevo para datos de plata                                                                |

---

## Fuera de alcance

Explicitarlo evita que se cuele a mitad de camino:

- **Detalle de los comprobantes** (ítems, cantidades, precios unitarios). Solo cabecera.
- **Emisión de CPE a SUNAT** ni integración con OSE.
- **Libros electrónicos SLE-PLE** (Registro de Ventas 14.1 / Compras 8.1). Requieren detalle por ítem.
- **Inventario, costo de ventas y kardex.** Imposibles sin detalle.
- **Detracciones, percepciones y retenciones IGV.** Se reservan campos, no se implementa la lógica.
- **Planillas y nómina.**
- **Multi-moneda más allá de PEN y USD.**
- **Facturación recurrente o suscripciones.**

Consecuencia directa de trabajar solo con cabecera: el IGV se carga o se deriva del total, no se calcula por ítem, y los reportes son gerenciales (caja, flujo, cuentas por cobrar/pagar, ventas por cliente), no libros oficiales.

---

## Usuarios: no son contadores

Los dos usuarios finales son un **administrador** (dueño o encargado del negocio) y un **vendedor**. Ninguno tiene formación contable. Esto es una restricción de arquitectura, no un detalle de diseño: determina qué se muestra, con qué palabras y en qué orden.

### Regla de oro

> El modelo de datos sigue siendo contable y riguroso. **La superficie no.**

El ledger, los `CHECK` aritméticos, los catálogos SUNAT, el correlativo parcial y la RLS se quedan exactamente como están diseñados. Lo que cambia es que el usuario nunca los ve, nunca los nombra y nunca tiene que razonar en esos términos. El sistema traduce en ambos sentidos.

Lo que **no** se hace es simplificar el esquema para que la interfaz sea más fácil. Eso produce un sistema agradable que no sirve para declarar impuestos ni para una auditoría, y corregirlo después implica migrar datos ya cargados.

### La tarea de cada perfil

Los dos perfiles tienen tareas primarias distintas y por lo tanto pantallas de inicio distintas. Darles la misma pantalla es el error más común.

| Perfil            | Tarea principal        | Qué necesita su pantalla inicial                               |
| ----------------- | ---------------------- | -------------------------------------------------------------- |
| **Vendedor**      | **Actuar**: cobrar     | Un botón gigante, el total del día y nada más. No un dashboard |
| **Administrador** | **Decidir**: controlar | Números accionables con su fecha de corte, y accesos directos  |

#### Pantalla del vendedor

Tres elementos, en este orden, sin scroll en un celular:

1. Botón principal **`Cobrar`** (grande, una sola acción primaria visible).
2. **`Hoy cobré: S/ 1,240`** con la hora de actualización.
3. **`Mis ventas de hoy`** — lista corta de las últimas, con estado legible.

Nada más. Sin gráficos, sin KPIs, sin menú de doce opciones. Cada elemento extra en esta pantalla le resta velocidad al cobro, que es lo único que el vendedor hace veinte veces por día.

#### Pantalla del administrador: «Resumen del día»

Un número por tarjeta, cada uno con su alcance y su frescura, y cada uno accionable:

| Tarjeta           | Qué muestra                                     | Qué permite hacer desde ahí       |
| ----------------- | ----------------------------------------------- | --------------------------------- |
| **Caja**          | `S/ 1,450` · «desde la apertura a las 08:15»    | Abrir `Cerrar caja`               |
| **Bancos**        | `S/ 8,320` total, desglosado por cuenta         | Ver movimientos                   |
| **Me deben**      | `S/ 2,180` · «12 cobros pendientes, 3 vencidos» | Ver la lista y registrar un cobro |
| **Debo**          | `S/ 940` · «5 pagos pendientes, 1 vence mañana» | Ver la lista y registrar un pago  |
| **Ventas de hoy** | `S/ 3,600` · «18 ventas»                        | Ver detalle                       |

**Regla estricta:** una tarjeta entra solo si el administrador puede _hacer algo_ con ese número. «Total de registros en la base» no entra. «Ventas del mes pasado comparado con el anterior» no entra salvo que cambie una decisión. Un panel con doce mosaicos decorativos empuja la tarea fuera de la pantalla y no responde ninguna pregunta.

Como el negocio maneja **una sola caja y un local**, el Resumen del día no agrega ni filtra por ubicación. Es un número por concepto, directo. Si más adelante aparece un segundo local, el esquema ya lo soporta —el índice único parcial de `cash_sessions` es por cuenta, no global— y lo único que cambia es que estas tarjetas pasan a llevar un selector de caja arriba.

### Cualquier dispositivo

El vendedor cobra desde el dispositivo que tenga a mano: celular, tablet o la PC del local. Eso está confirmado y tiene consecuencias de diseño que conviene no subestimar.

**«Cualquier dispositivo» no significa menos trabajo de interfaz, significa más.** Apuntar solo a celular permite descuidar el teclado; apuntar solo a escritorio permite descuidar el tacto. Apuntar a los dos obliga a que la misma pantalla funcione bien en ambas condiciones.

| Condición                                 | Requisito                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Celular, con el pulgar, de pie, con apuro | Botones de 44×44 px mínimo, campo de importe con teclado numérico y foco automático, nada que requiera precisión de puntero, cero scroll en el flujo de cobrar                                   |
| PC, con mouse y teclado físico            | Los mismos botones siguen funcionando, pero el flujo de cobrar se completa con `Enter` y sin tocar el mouse. Atajos de teclado en las acciones repetitivas                                       |
| Tablet del mostrador, pantalla al sol     | Contraste 4.5:1 en texto normal y 3:1 en controles. Nada comunicado solo por color. Los metadatos chicos y pálidos —justo donde iría la hora del movimiento— son lo primero que se pierde al sol |
| Ancho variable                            | Ninguna tabla de movimientos se corta ni oculta columnas necesarias para decidir. En celular, la fila se apila; el importe y el estado siempre visibles                                          |

Y una consecuencia de alcance que hay que decidir conscientemente: **un navegador no da offline confiable.** Una PWA puede encolar operaciones con un service worker, pero el funcionamiento real sin señal —cobrar en la calle, con el local sin internet— es territorio de la app nativa de la Slice 12. Mientras tanto, el comportamiento correcto es el que ya está en la tabla de estados: decir la verdad sobre qué se guardó y qué no, y garantizar con la clave de idempotencia que reintentar no duplique el cobro.

### Glosario: lo que dice el código vs. lo que ve el usuario

Tabla obligatoria. Los términos de la derecha son los únicos permitidos en la interfaz, y viven centralizados en un solo módulo (no dispersos en cada pantalla) para que traducir no sea una decisión local.

| Interno (código y base de datos)            | Lo que ve el usuario                                |
| ------------------------------------------- | --------------------------------------------------- |
| `ledger_entries`                            | Movimientos                                         |
| `cash_sessions`                             | Caja abierta · Cerrar caja                          |
| `cash_adjustments`                          | Ajuste por diferencia                               |
| `denomination_counts`                       | Billetes y monedas                                  |
| `expected_amount`                           | La caja debería tener                               |
| `counted_amount`                            | Conté                                               |
| `difference_amount`                         | Diferencia                                          |
| `payment_obligations` (receivable)          | Por cobrar                                          |
| `payment_obligations` (payable)             | Por pagar                                           |
| `payments` (direction `in`)                 | Cobro                                               |
| `payments` (direction `out`)                | Pago                                                |
| `counterparties` (`is_customer`)            | Clientes                                            |
| `counterparties` (`is_supplier`)            | Proveedores                                         |
| `accounts` (`cash_box` / `bank` / `wallet`) | Caja · Banco · Yape o Plin                          |
| `voucher_type` `01` / `03`                  | Factura · Boleta — **nunca el código**              |
| `payment_method` `013` (crédito interno)    | **Fiado**                                           |
| `payment_method` `001`/`003`                | Transferencia                                       |
| `status: voided`                            | Anulado                                             |
| `subtotal` (valor de venta)                 | No se muestra en el flujo normal                    |
| `igv_amount`                                | No se muestra en el flujo normal                    |
| `total`                                     | **Total**                                           |
| `is_credit_fiscal`                          | Solo en compras, desde la Slice 7                   |
| `sunat_status`                              | Visible solo al cargar históricos, desde la Slice 4 |
| `cpe_hash`, `cdr_url`, `xml_url`            | Invisibles hasta la Slice 13                        |
| `idempotency_key`                           | Invisible, siempre                                  |
| `internal_number`                           | Invisible, siempre                                  |

Términos que **sí** usan, porque son parte de su vocabulario cotidiano: _caja, banco, boleta, factura, fiado, anular, Yape, Plin, cierre, arqueo_ (solo si el administrador ya lo dice; si no, «contar la plata»).

Términos que **nunca** aparecen: _ledger, asiento, partida, devengo, valor de venta, crédito fiscal, detracción, percepción, retención, catálogo, correlativo, comprobante de pago, conciliación_. Si uno se filtra a la UI, es un defecto.

### Ingreso de importes: por el total

El formulario de venta tiene **un solo campo de importe**: `Total`. El usuario tipea lo que cobró.

El sistema deriva internamente, en `Decimal`:

```
valor_de_venta = total / 1.18
igv_amount     = total - valor_de_venta
subtotal       = valor_de_venta
```

Y guarda los tres, con el `CHECK` de consistencia intacto. La base nunca pierde rigor; el usuario nunca hace aritmética tributaria.

- Casilla **«¿Incluye IGV?»** marcada por defecto. Desmarcarla significa que el total ingresado ya es el valor de venta.
- Enlace discreto **`Ver desglose`** que despliega los tres valores en solo lectura. El vendedor nunca lo abre; el contador lo va a agradecer en Slice 13.
- En operaciones en USD se pide el total en dólares y el tipo de cambio, y se muestra el equivalente en soles en vivo, porque el negocio piensa en soles.

### Prevención en vez de mensajes de error

Un usuario no contable **no puede recuperarse** de un mensaje técnico. «Error: medio de pago no permitido según Ley 28194» no le dice qué hacer. Por eso las reglas legales se aplican deshabilitando la opción y explicando en el lugar, antes del envío.

| Regla                  | Mal implementado     | Bien implementado                                                                                                    |
| ---------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Bancarización          | Error al guardar     | Botón `Efectivo` deshabilitado + «Para montos sobre S/ 2,000 el pago debe ir por banco, Yape o tarjeta. [¿Por qué?]» |
| RUC inválido           | «Documento inválido» | Mientras tipea: «El RUC tiene 11 dígitos y termina en dígito verificador. Revisa el último número.»                  |
| Boleta sin identificar | Error                | Opción «Cliente sin identificar» disponible bajo el monto vigente, sin fricción                                      |
| Caja ya abierta        | Error al abrir       | El botón dice `Continuar con la caja abierta`                                                                        |

Detalle de accesibilidad que importa aquí: un control deshabilitado **no recibe foco de teclado**, así que la explicación no puede vivir solo en un tooltip del botón deshabilitado. Va en texto visible al lado, o en un enlace «¿Por qué?» que sí es alcanzable.

Y en todos los casos el monto umbral se lee de `packages/domain`, nunca hardcodeado en la vista.

### Los tres flujos que definen la experiencia

#### Cobrar (vendedor) — máximo 3 toques

```
1. [Cobrar]
2. Total: [ S/ 118 ]          ← teclado numérico, foco automático
   Cliente: [ Sin identificar ▾ ]   ← opcional, siempre con salida rápida
3. ¿Cómo pagó?
   [ Efectivo ] [ Yape ] [ Plin ] [ Tarjeta ] [ Transferencia ] [ Fiado ]
   ← botones de 44×44 px mínimo, con ícono Y texto
4. ✓ Listo. Cobraste S/ 118 en efectivo.
   [ Ver boleta ]  [ Nueva venta ]
```

Ningún paso pide serie, correlativo, tipo de comprobante ni IGV. Esos se resuelven solos: el sistema elige boleta por defecto para «Sin identificar» y persona natural, factura si el cliente tiene RUC, y el correlativo se asigna según la regla de la Slice 4.

#### Cerrar caja (administrador)

Redactado como una conversación, no como un formulario contable:

```
La caja debería tener  S/ 1,450
   Apertura            S/   200
   Cobros en efectivo  S/ 1,300
   Salidas             S/   -50

¿Cuánto contaste?
   [ Billetes ]  200 × [2]  100 × [8]  50 × [3]  20 × [5]  10 × [0]
   [ Monedas  ]   5 × [4]   2 × [6]   1 × [3]   0.50 × [2]
   Total contado: S/ 1,450

✓ Coincide. [Cerrar caja]
```

Si no coincide, en vez de un campo `difference_amount`:

```
⚠ Faltan S/ 20
   ¿Qué hacemos?
   ( ) Dejar la diferencia y revisar después
   ( ) Registrarla como faltante
   [Cerrar caja igual]
```

El conteo por denominación no es decoración: hace que contar sea mecánico y evita el error de sumar mal a mano, que es la causa real de la mayoría de las diferencias.

Y el estado nunca se comunica **solo con color**. «Faltan S/ 20» lleva texto, no únicamente rojo: un usuario daltónico o una pantalla al sol del mostrador no lo leen.

#### Resumen de movimientos (administrador)

Lista plana, una fila por movimiento, con **nombre de persona** y no identificadores:

```
Hoy
  14:32  María  cobró  S/  118  Efectivo   Venta #1042
  14:10  María  cobró  S/  350  Yape       Venta #1041
  13:55  —      salió  S/   50  Efectivo   Compra de agua
```

Es la vista que reemplaza al «log de auditoría». El administrador necesita saber _quién hizo qué_, no consultar una tabla con UUIDs.

### Reportes: tarjetas fijas

Nada de constructor de reportes. Una grilla de tarjetas con nombre en lenguaje llano, cada una abre su reporte y ofrece `[ Ver ]` `[ PDF ]` `[ Excel ]`:

| Tarjeta             | Responde a la pregunta              |
| ------------------- | ----------------------------------- |
| **Caja de hoy**     | «¿Cuánto entró y cuánto salió hoy?» |
| **Lo que me deben** | «¿Quién no me pagó todavía?»        |
| **Lo que debo**     | «¿A quién le tengo que pagar?»      |
| **Ventas del mes**  | «¿Cuánto vendí?»                    |
| **Compras del mes** | «Cuánto gasté en mercadería?»       |
| **IGV del mes**     | «¿Cuánto le toca a SUNAT?»          |

Los filtros se limitan a un rango de fechas con atajos (`Hoy` · `Ayer` · `Este mes` · `Mes pasado`), no a un panel de criterios. Ningún reporte expone códigos de catálogo ni nombres de columnas.

### Estados que hay que diseñar explícitamente

| Estado                      | Qué se muestra                                                                        | Qué se evita                                                |
| --------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Sin ventas todavía**      | «Todavía no registraste ninguna venta.» + `[ Registrar mi primera venta ]`            | Una tabla vacía con encabezados, que parece roto            |
| **Búsqueda sin resultados** | «Ninguna venta coincide con “Gómez”.» + `[ Borrar búsqueda ]`                         | Borrarle el criterio al usuario o dejar el panel en blanco  |
| **Cargando**                | Qué se está cargando y espacio reservado                                              | Una pantalla en blanco que parece caída                     |
| **Pago no guardado**        | «El pago no se guardó. **Puedes reintentar tranquilo: no se va a cobrar dos veces.**» | «Error 500» o un mensaje que deje dudando si el cobro entró |
| **Saldo viejo**             | «Caja: S/ 1,450 · actualizado 14:32»                                                  | Mostrar un total viejo como si fuera actual                 |
| **Cero vs. sin dato**       | `S/ 0` cuando es cero; «Sin registros» cuando no hay dato                             | Inventar un cero donde falta información                    |

El caso «pago no guardado» es el más importante de la tabla. La clave de idempotencia garantiza que reintentar no duplica el cobro — **y el mensaje tiene que decírselo al usuario**, porque si no, un vendedor ante una red mala no reintenta y pierde la venta, o reintenta dos veces y se asusta.

Si un guardado falla, se conserva lo que el usuario ya tipeó.

### Reglas de composición

- **Jerarquía clara.** El título identifica el lugar, los encabezados agrupan, las etiquetas nombran controles. Si todo es grande y negrita, nada destaca. La mayor emphase es para la tarea actual.
- **Números alineados.** Columnas de importes alineadas a la derecha con la misma precisión siempre. `9`, `12` y `105` tienen que poder compararse de un vistazo; eso es justamente «rápido control».
- **Agrupar con cercanía, no con cajas.** Meter cada etiqueta y valor en su propia tarjetita anidada hace todo más difícil de leer y consume espacio. Un grupo significativo y contenido alineado alcanza.
- **Contraste.** Texto normal mínimo 4.5:1, texto grande 3:1, y 3:1 para los elementos que identifican controles y estados. Los metadatos chicos y de bajo contraste —justo donde iría la hora del movimiento— son lo primero que se pierde en una pantalla al sol.
- **Estados visibles.** Seleccionado, deshabilitado, hover y foco de teclado distinguibles entre sí. El foco no debe confundirse con la selección.
- **Movimiento con propósito.** Una transición corta que ayude a seguir un cambio, no animar cada fila por prolijidad. Respetar `prefers-reduced-motion` y que todo se entienda sin animación.
- **Toques de 44×44 px** mínimo en móvil, y que el ícono pintado chico no implique un área de toque chica.
- **Sin íconos solos.** Todo ícono lleva texto o nombre accesible. Un vendedor apurado no decodifica pictogramas ambiguos.
- **Etiquetas que predicen el resultado.** `[ Cerrar caja ]` y no `[ Continuar ]`. `[ Registrar cobro ]` y no `[ Gestionar ]`. `[ No se guardó el pago. Reintentar. ]` y no `[ Algo salió mal ]`.

### Permisos en lenguaje llano

Cuatro perfiles con nombre propio, sin pantalla de configuración de permisos. Hoy el negocio usa los dos primeros; los otros dos existen para no tener que reescribir la matriz cuando aparezcan:

| Perfil                      | Puede                                         | No puede                                                         |
| --------------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| **Administrador**           | Todo                                          | —                                                                |
| **Cajero**                  | Abrir y cerrar caja, registrar cobros y pagos | Anular comprobantes, ver bancos, ajustar diferencias sin aprobar |
| **Vendedor**                | Cobrar, ver sus ventas del día                | Cerrar caja, anular, ver bancos                                  |
| **Contador** (solo lectura) | Ver y exportar todo                           | Anular, ajustar caja, modificar nada                             |

CASL sigue por debajo; lo que no se expone es la matriz. El administrador elige un nombre de perfil al dar de alta un usuario y nada más.

---

## Módulo de configuración

Seis páginas, una por área. El módulo existe para que el administrador cargue y mantenga los datos de la empresa sin tocar la base y sin necesitar un contador al lado.

### Regla de forma

> Seis páginas con nombre propio, nunca una lista plana de ajustes.

Un administrador que no es contador no navega cuarenta interruptores. Cada página tiene un nombre que dice qué se hace ahí y ninguna mezcla dos temas. Si una configuración nueva no encaja en ninguna de las seis, es señal de que hay que pensarla, no de que hay que agregarla.

### Las seis páginas

| Página                  | Qué contiene                                                                                                                            | Tabla                           | Quién edita                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------- |
| **Mi empresa**          | Razón social, nombre comercial, RUC, dirección, teléfono, email, logo, régimen tributario, actividad económica, comprobante por defecto | `organizations`                 | Administrador                             |
| **Cajas y bancos**      | Alta y edición de cajas, cuentas bancarias con su CCI, Yape y Plin                                                                      | `accounts`                      | Administrador                             |
| **Formas de pago**      | Cuáles están activas, en qué orden aparecen al cobrar y cuáles piden número de operación                                                | `payment_method_configs`        | Administrador                             |
| **Usuarios y perfiles** | Alta, baja y perfil de cada persona                                                                                                     | Better Auth                     | Administrador                             |
| **Comprobantes**        | Línea de tiempo de series por tipo, con modo de numeración, período de uso y rango. Solo ventas                                         | `voucher_series`                | Administrador, **con motivo obligatorio** |
| **Impuestos y límites** | Tasa de IGV, umbral de bancarización, monto de boleta sin identificar                                                                   | `tax_rates`, `legal_thresholds` | Administrador, **con motivo obligatorio** |

Las dos últimas llevan una advertencia visible en la propia página. No es burocracia: son los dos lugares donde un cambio mal hecho tiene consecuencias que no se pueden deshacer. Un correlativo corrido deja un hueco en la secuencia que consume SUNAT; una tasa mal cargada cambia el IGV de todos los comprobantes nuevos.

El **Contador** entra a las seis en modo lectura, igual que al resto del sistema. El **Vendedor** no ve el módulo.

### Series y correlativos

La página «Comprobantes» no es una tabla de contadores: es una **línea de tiempo por tipo de comprobante**.

```
Facturas
  F001   01/2023 ───── 06/2025   manual   «Sistema X»    1 ─ 500     cerrada
  F001   07/2025 ───── hoy       auto     este sistema   501 ─ …     vigente ★

Boletas
  B001   01/2023 ───── hoy       manual   «Sistema X»    1 ─ 3420    vigente ★
```

Ese dibujo responde directo a lo que el administrador necesita saber: qué numeración usó, cuándo cambió, hasta dónde llegó cada una y cuál manda ahora. Una tabla de filas sueltas no lo comunica.

Acciones disponibles, todas solo Administrador:

| Acción                             | Qué pide                                               | Por qué                                                                     |
| ---------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------- |
| **Nueva serie**                    | Tipo, serie, modo, período y rango                     | —                                                                           |
| **Cerrar serie**                   | `valid_to`; el `last_used_correlativo` ya está cargado | Una serie abierta de más permite cargar en la numeración vieja por error    |
| **Cambiar el último número usado** | **Motivo obligatorio**                                 | Es la operación que puede crear un hueco o un duplicado ante SUNAT          |
| **Marcar como predeterminada**     | —                                                      | Solo puede haber una vigente por tipo; el índice único parcial lo garantiza |

Y al dar de alta una serie en modo `auto`, el formulario pregunta **«¿en qué número te quedaste en el sistema anterior?»**. No es un detalle cosmético: es el dato que evita que la numeración nueva choque con comprobantes ya declarados.

### Validación de la numeración al cargar

| Situación                     | Comportamiento                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Duplicado en ventas**       | Bloqueo duro: «Ya existe una factura F001-00000450 del 12/03/2025. Revisa el número.»                    |
| **Duplicado en compras**      | Bloqueo duro por proveedor: «Ya tienes cargada la factura F001-00000450 de este proveedor.»              |
| **Hueco en ventas**           | Aviso, nunca bloqueo: «F001-00000451 no está registrado.» con `[Cargar igual]` y `[Marcar como anulado]` |
| **Hueco en compras**          | Aviso por proveedor: «De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?»                         |
| **Serie cerrada**             | Permite cargar con aviso: «Esta serie se usó hasta 06/2025. ¿Es un comprobante atrasado?»                |
| **Fuera del rango declarado** | Aviso: «Esta serie está declarada del 1 al 500.» Detecta un error de tipeo sin impedirlo                 |

**Marcar como anulado** es la opción que hace usable el aviso de hueco: crea un comprobante con `status = 'voided'`, importes en cero y sin contraparte, que ocupa el correlativo sin inventar una venta falsa. Sin esa salida, el administrador que migra historial queda con una lista de avisos que no puede limpiar y termina ignorándolos todos.

Regla general de los dos cuadros: **lo que siempre es un error se bloquea; lo que puede ser legítimo se avisa.** Solo el duplicado bloquea.

### Valores que cambian por ley

La tasa de IGV y los umbrales legales **no son un valor mutable**: son una serie con vigencia. Cada registro lleva `valid_from`, `valid_to` y la norma que lo origina, y la interfaz muestra esa norma al lado del número para que el administrador sepa que no es un valor inventado por el sistema.

Y cada comprobante copia la tasa que le tocó en su propia fila (`igv_rate`). Cambiar la configuración después no reescribe el pasado: una boleta de 2025 sigue llevando la tasa de 2025 aunque en 2027 cambie.

### Lo que no se configura

Hay datos que parecen de la empresa y son norma. Viven hardcodeados en `packages/domain`:

| No configurable         | Por qué                                                                   |
| ----------------------- | ------------------------------------------------------------------------- |
| Zona horaria            | Fija en `America/Lima`. Cambiarla corrompe correlativos y cierres de caja |
| Catálogos SUNAT         | El código `01` significa Factura y no puede significar otra cosa          |
| Fórmula del IGV         | Es ley, no preferencia                                                    |
| Monedas disponibles     | PEN y USD, lista cerrada                                                  |
| Formato del correlativo | `F001-00000123` lo define SUNAT                                           |
| Decimales del dinero    | 2, fijos                                                                  |
| Enums internos          | Estados de pago, de comprobante y de caja                                 |

La página «Impuestos y límites» deja editar el **valor** del umbral —porque la ley lo cambia— pero nunca la regla de que el umbral existe ni qué pasa al superarlo.

Dejar editar estas cosas es cómo un sistema se vuelve imposible de mantener: un administrador que renombra «Efectivo» a «Plata» rompe la trazabilidad con SUNAT sin saberlo.

### Historial y deshacer

Cada cambio de configuración escribe en `config_audit_log`. Cada página muestra **«Cambios recientes»** con quién, cuándo, qué campo, de qué valor a qué valor, y un botón **`Deshacer`** sobre el último.

Deshacer no borra la entrada anterior: escribe una nueva con `action = 'revert'`. El historial completo queda, igual que en el ledger.

Esto importa más de lo que parece porque los usuarios no contadores van a configurar mal alguna vez. Sin historial, el sistema empieza a comportarse raro sin causa aparente y nadie puede diagnosticarlo.

### Asistente de primera vez

No es cosmético, es una condición de funcionamiento: **sin una caja creada el sistema no puede registrar ningún cobro**, porque todo pago mueve una cuenta.

```
Paso 1  Mi empresa        → razón social, RUC (validado con mod-11), régimen tributario
Paso 2  Tu caja           → nombre y monto de apertura
Paso 3  Tus comprobantes  → ¿los numeras tú o vienen numerados de otro sistema?
                            serie, y el último número usado antes de arrancar
Paso 4  Cómo cobras       → qué formas de pago aceptas, y en qué orden
Paso 5  Quién entra       → crear el usuario del vendedor con su perfil
✓ Listo. [ Ir a cobrar ]
```

El Paso 3 es el que evita el problema más caro del traspaso. Si la empresa viene de otro sistema, la respuesta es «vienen numerados» y el modo queda en `manual`; si arranca de cero, es «los numero yo» y queda en `auto` desde el 1. Preguntarlo explícitamente cuesta una pantalla y evita que alguien descubra en Slice 13 que su numeración choca con la del sistema anterior.

Mientras `organizations.is_setup_complete` sea `false`, la aplicación muestra el asistente en vez del panel. Cada paso es editable después desde su página correspondiente, así que el asistente no crea un camino paralelo de datos.

Y si más adelante falta algo, el bloqueo es con ayuda y no con error: «Te falta crear tu caja para poder cobrar. **[Crear caja]**», nunca «Error: no existe cuenta asociada».

---

## Plan de entrega vertical

El plan anterior era por capas horizontales (dominio → base → API → contrato → web). Queda **reemplazado**: con ese orden no hay nada demostrable hasta bien avanzada la Fase 5, y no se puede validar nada con el usuario real en el camino.

Ahora la unidad de entrega es la **slice vertical**: una capacidad que el usuario puede ver y usar, atravesando todas las capas de una vez. Cada slice termina con una demo ejecutable, tests verdes y un commit propio. Ninguna slice es «solo la base de datos» ni «solo el backend».

> **Modalidad acordada:** ejecución **100% local con calidad _production-ready_** en cada slice (pruebas unitarias, integración con Postgres real en Testcontainers, E2E móvil/escritorio en Playwright, lint, typecheck, `turbo build` y build Docker de producción local). Al completar las Slices 0–11 (Fase Web), se ejecuta la etapa de salida a producción en servidor real antes de iniciar la App Móvil (Slice 12).

### Reglas del plan

| Regla                                                                   | Por qué                                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Una slice por vez. Nunca dos en paralelo sobre el mismo código          | Se pisan, y la demo deja de ser atribuible a un cambio                  |
| Cada slice termina con una demo que se puede ejecutar                   | Si la demo no corre, la slice no está terminada, aunque los tests pasen |
| Cada slice termina en su propio commit                                  | Permite revisar, revertir y retomar sin desenredar trabajo mezclado     |
| `packages/domain` crece dentro de cada slice, no antes                  | La lógica pura se escribe cuando la slice la necesita. No se especula   |
| Si hay que tocar algo fuera del alcance declarado, se para y se reporta | Es lo único que hace que el alcance signifique algo                     |

### La única excepción: Slice 0

La Slice 0 es un **esqueleto caminante**: un hilo finísimo que atraviesa todas las capas sin entregar ninguna función de negocio. Su propósito es probar que el stack funciona junto —monorepo, Docker, migraciones, auth, contrato generado, web— antes de construir nada encima. Es deliberadamente la última vez que este plan es horizontal.

### Las slices

| #      | Slice                          | Qué puede hacer el usuario al terminar                                       | Depende de |
| ------ | ------------------------------ | ---------------------------------------------------------------------------- | ---------- |
| **0**  | Esqueleto caminante            | Iniciar sesión y ver su nombre en una página protegida                       | —          |
| **1**  | Series y correlativos          | Cargar sus series y el último número usado, y ver el próximo calculado       | 0          |
| **2**  | Cuentas y movimientos          | Crear la caja y los bancos, registrar ingresos y egresos, ver el saldo       | 0          |
| **3**  | Clientes y proveedores         | Dar de alta contrapartes con RUC o DNI validado                              | 0          |
| **4**  | Registrar una venta            | Tipear solo el total, y que el sistema derive el IGV y asigne el correlativo | 1, 3       |
| **5**  | Cobrar una venta               | Cobrar en tres toques y ver la caja moverse                                  | 2, 4       |
| **6**  | Cerrar caja                    | Contar la plata por denominación y cerrar con la diferencia calculada        | 5          |
| **7**  | Registrar una compra y pagarla | Cargar facturas de proveedores con detección de duplicados, y pagarlas       | 3, 5       |
| **8**  | Resumen del día                | Ver caja, bancos, por cobrar, por pagar y ventas de hoy en una pantalla      | 5, 6       |
| **9**  | Fiado                          | Vender al crédito, cargar cuotas y cobrarlas parcialmente                    | 5, 7       |
| **10** | Reportes                       | Ver los reportes y descargarlos en PDF y Excel                               | 8, 9       |
| **11** | Asistente de primera vez       | Instalar el sistema y quedar operativo sin tocar la base                     | 1, 2, 5    |
| **12** | App móvil                      | Cobrar desde el celular con lector de QR y sin señal                         | 5          |
| **13** | Emisión CPE y detalle de ítems | Emitir a SUNAT y llevar libros electrónicos                                  | 4, 10      |

El orden no es caprichoso: cada fila depende solo de slices anteriores. La cadena crítica es `0 → 1 → 4 → 5 → 6`, que es justo el camino del dinero.

### El asistente se construye de a pasos, no al final

La Slice 11 parece tardía y lo es a propósito: el asistente orquesta páginas que tienen que existir primero. Pero **cada paso se agrega cuando su página está lista**. La Slice 1 aporta «Tus comprobantes», la Slice 2 «Tu caja», la Slice 5 «Cómo cobras». Lo que la Slice 11 agrega es el encadenado, el guardado de `is_setup_complete` y el bloqueo amable de la app hasta terminarlo.

### Qué pasa con las capas del plan viejo

Nada se pierde. El contenido técnico sigue vigente y vive en las secciones de referencia de este documento; lo que cambia es el **orden de construcción**. En vez de «escribir todo `packages/domain` en la Fase 1», cada slice escribe la parte que necesita con sus tests:

| Slice | Qué agrega a `packages/domain`                                     |
| ----- | ------------------------------------------------------------------ |
| 0     | El tipo `Money` sobre `decimal.js` y el helper de fecha de negocio |
| 1     | `parseVoucherId`, `formatVoucherId`, regla del próximo correlativo |
| 3     | `isValidRuc` (mod-11), `isValidDni`                                |
| 4     | Cálculo de IGV desde el total, enums de catálogo 01 y 06           |
| 5     | Catálogo 59 de medios de pago, umbrales de bancarización           |

La consecuencia práctica es que el primer código que existe es código que el usuario puede usar, no una biblioteca que nadie ve.

### Dos decisiones que siguen vigentes del plan viejo

- **La web es responsive y PWA-first.** Confirmado que el vendedor cobra desde cualquier dispositivo, la Slice 5 tiene que funcionar en el navegador del teléfono, de la tablet y de la PC. La Slice 12 (nativa) agrega lo que un navegador no da: lector de QR de Yape/Plin y de DNI, funcionamiento real sin señal, notificaciones.
- **Una caja, un local.** `cash_sessions` queda como está diseñado y el Resumen del día no agrupa por ubicación. El esquema ya tolera un segundo local sin migración.

---

## Cómo llevar este plan a un agente

El plan está pensado para ejecutarse con un agente de codificación. Tres reglas hacen que funcione.

### 1. Un archivo por slice, no un documento único

Este documento supera las 1400 líneas. Pasárselo entero a un agente como contexto de una tarea acotada le consume la ventana y le difumina el alcance. La estructura que funciona:

```
docs/
  architecture.md                 ← este documento: referencia compartida
  slices/
    00-esqueleto-caminante.md
    01-series-correlativos.md
    02-cuentas-y-movimientos.md
    03-clientes-y-proveedores.md
    ...
```

Cada misión recibe **su archivo de slice** y una referencia a `architecture.md` para el contexto compartido. Nunca el documento entero pegado en cada prompt.

### 2. Precedencia explícita

El archivo de slice copia el DDL de sus tablas para que el agente no tenga que buscarlo en 1400 líneas. Si la copia y `architecture.md` discrepan, **`architecture.md` gana** y la slice está mal.

Esa regla va escrita en el encabezado de cada archivo. Sin ella, un agente encuentra la discrepancia y la «arregla» en la dirección equivocada, que es exactamente el fallo que más cuesta detectar después.

### 3. Plantilla de slice

Todos los archivos siguen la misma forma. La uniformidad importa: un agente rinde más cuando sabe dónde está cada cosa.

```markdown
# Slice NN — <nombre>

> Autoridad: docs/architecture.md. Si este archivo y aquel discrepan, gana architecture.md.

## Objetivo de usuario

Una frase: qué puede hacer el usuario al terminar que antes no podía.

## Demo

Pasos numerados y observables. Es la prueba de terminado.

## Depende de

Slice NN terminada, con su demo funcionando.

## Alcance permitido

Rutas explícitas que esta slice puede crear o modificar.

## Fuera de alcance

Lo que NO se toca, aunque parezca relacionado.

## Modelo de datos

DDL de las tablas de esta slice, copiado de architecture.md.

## Endpoints

Método, ruta, request, response y errores.

## Pasos

Orden sugerido, test-first donde aplique.

## Criterios de aceptación

Uno por comportamiento observable, verificable.

## Comandos de verificación

Los comandos exactos que deben salir en verde.

## Definición de terminado

Tests verdes + demo ejecutable + textos de ayuda actualizados + commit propio.
```

Las dos secciones que más importan son **Alcance permitido** y **Fuera de alcance**. Son las que evitan que un agente con buena intención reescriba media base de datos para resolver una slice chica.

Y la regla de conducta que las acompaña, que va escrita en cada archivo: si para terminar hay que tocar algo de «Fuera de alcance», el agente **para y reporta**, no lo hace.

### Si usas Antigravity

Lo de arriba es deliberadamente independiente de la herramienta: una misión por slice, un archivo de brief, alcance explícito, criterios verificables. Ese formato se pega como misión sin adaptación.

Lo que conviene aprovechar de un agente que maneja editor, terminal y navegador a la vez:

| Aprovechar                                     | Cómo aplica a este proyecto                                                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **El navegador como oráculo**                  | Buena parte de estas slices son visuales: la línea de tiempo de series, el cierre de caja por denominaciones, el resumen del día. Que el agente las abra y las mire da más información que mil tests de unidad |
| **Evidencia de la demo**                       | La sección «Demo» de cada slice está escrita como pasos observables a propósito: pide que los ejecute y capture el resultado. Una slice sin captura es una slice no verificada                                 |
| **Misiones secuenciales**                      | Las slices son dependientes por construcción. Paralelizar solo tiene sentido entre slices sin código compartido, y en este plan son pocas (2 y 3, por ejemplo)                                                 |
| **Terminal para los comandos de verificación** | La sección existe justamente para que el agente los corra y reporte la salida real, no para que afirme que pasan                                                                                               |

No conozco las convenciones de archivo específicas de la herramienta lo bastante como para afirmarlas, así que no las invento. La estructura de `docs/slices/` funciona como repositorio de misiones independientemente de cómo se importen.

---

## Stack completo

Versiones verificadas contra `registry.npmjs.org` y Docker Hub el **2026-12-01**. No son de memoria: cada una se consultó, incluidas sus `peerDependencies`, que es donde aparecen las incompatibilidades reales.

> Estas versiones envejecen. La tabla es una foto, no una promesa. Antes de la Slice 0 hay que re-verificar con `npm view <paquete> version` y leer la sección «Incompatibilidades detectadas» con los datos del día.

### Criterio de elección

No es «la última que existe», es «la última que este stack soporta»:

| Regla                                                             | Aplicación                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Tomar el tag `latest` de npm                                      | Por defecto, en todos los paquetes                                                                                 |
| **Bajar una línea si una dependencia crítica no declara soporte** | Aplicado a TypeScript: `@nestjs/swagger` limita a `^6.0.0`, así que no se usa TS 7 aunque sea `latest`             |
| Nunca RC, beta, canary ni alpha                                   | Es un sistema que maneja plata; se anotan aparte en «Versiones que no hay que usar»                                |
| Pinear el minor exacto en pre-1.0                                 | `@hey-api/openapi-ts`, `drizzle-orm`, `drizzle-kit`, `@opentelemetry/sdk-node`: rompen compatibilidad entre minors |
| `@types/node` igual al major del runtime                          | Runtime Node 24 → `@types/node` 24.x. El `latest` es 26.x y describiría una API que no existe en el servidor       |

### Runtime y toolchain

| Componente          | Versión                         | Nota                                                                              |
| ------------------- | ------------------------------- | --------------------------------------------------------------------------------- |
| Node.js             | **24 LTS** (instalado: 24.18.0) | Satisface los `engines` de todo el stack. Vitest 5 excluye explícitamente Node 25 |
| `@types/node`       | **24.19.4**                     | No usar 26.6.11 (`latest`): despareja del runtime                                 |
| pnpm                | **12.23.0**                     | Instalado y verificado                                                            |
| Docker Engine       | **29.9.3**                      | Docker Desktop se actualiza aparte                                                |
| PostgreSQL (imagen) | **`postgres:18`** (hoy 18.7)    | **Cambio respecto del plan anterior, que decía 17**                               |
| TypeScript          | **6.0.3**                       | **No 7.0.2**, ver «Incompatibilidades»                                            |

Sobre Postgres: existe `19.0`, pero es un major recién salido. Para datos de plata se elige **18**, que ya lleva un año de point releases y tiene soporte de cinco años. Subir a 19 es una decisión de más adelante, no de arranque.

### Núcleo

| Paquete                        | Versión     | Nota                                                                                                                                        |
| ------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `next`                         | **16.4.6**  | **Cambio: el plan decía Next.js 15.** Better Auth declara soporte para `^16.0.0`                                                            |
| `react` / `react-dom`          | **19.3.1**  | —                                                                                                                                           |
| `@nestjs/core`                 | **12.6.3**  | —                                                                                                                                           |
| `@nestjs/common`               | **12.6.3**  | Misma línea que core, siempre                                                                                                               |
| `@nestjs/platform-express`     | **12.6.3**  | —                                                                                                                                           |
| `@nestjs/swagger`              | **12.1.3**  | Queda **opcional**, ver «Incompatibilidades»                                                                                                |
| `drizzle-orm`                  | **0.45.4**  | Existe `1.0.0-rc.6`; no usarlo                                                                                                              |
| `drizzle-kit`                  | **0.31.11** | El desfasaje de numeración con `drizzle-orm` es normal en Drizzle                                                                           |
| `drizzle-zod`                  | **0.8.3**   | Confirma peer `zod ^3.25 \|\| ^4.0.0`: **sí soporta Zod 4**                                                                                 |
| `better-auth`                  | **1.7.29**  | Peers verificados: next `^16`, react `^19`, drizzle-orm `^0.45.2`. Todo compatible                                                          |
| `@better-auth/drizzle-adapter` | **1.7.29**  | Versionado en lockstep con `better-auth`                                                                                                    |
| `auth` (CLI)                   | **1.7.29**  | Provee `npx auth@latest generate` y `secret`                                                                                                |
| `@thallesp/nestjs-better-auth` | **2.8.0**   | Comunitario, documentado por Better Auth. Peers: `@nestjs/core ^11.1.6 \|\| ^12.0.0`, `typescript ^5.9.2 \|\| ^6.0.0` (tampoco admite TS 7) |
| `zod`                          | **4.6.7**   | Zod 4 es la línea estable actual. Resuelve el pendiente que tenía el documento                                                              |
| `turbo`                        | **2.11.13** | —                                                                                                                                           |
| `pg`                           | **8.23.1**  | Driver; es el que devuelve `numeric` como string                                                                                            |

### Complemento

| Capa               | Paquete                      | Versión         | Nota                                                                                        |
| ------------------ | ---------------------------- | --------------- | ------------------------------------------------------------------------------------------- |
| Móvil              | `expo`                       | **58.1.0**      | SDK 58                                                                                      |
|                    | `react-native`               | **0.88.1**      | —                                                                                           |
|                    | `expo-router`                | **58.0.33**     | Versionado junto al SDK                                                                     |
|                    | `expo-secure-store`          | **58.0.3**      | Para el token de sesión                                                                     |
|                    | `react-native-reanimated`    | **4.8.0**       | —                                                                                           |
|                    | `nativewind`                 | **4.2.7**       | Ver riesgo abajo                                                                            |
| Estado de servidor | `@tanstack/react-query`      | **5.108.4**     | —                                                                                           |
| UI web             | `shadcn` (CLI)               | **4.23.1**      | No es una dependencia: copia componentes al repo                                            |
|                    | `tailwindcss`                | **4.3.5**       | Tailwind 4 confirmado como línea estable                                                    |
| Permisos           | `@casl/ability`              | **7.1.3**       | —                                                                                           |
| Dinero             | `decimal.js`                 | **10.6.0**      | —                                                                                           |
| Fechas             | `date-fns`                   | **4.4.0**       | Existe `5.0.0-alpha`; no usarlo                                                             |
| OpenAPI desde Zod  | `zod-openapi`                | **6.0.3**       | **Reemplaza a `nestjs-zod`.** Peer `zod ^4.0.0`, publicado 2026-11-24                       |
| Cliente API        | `@hey-api/openapi-ts`        | **0.99.0**      | Pre-1.0: pinear exacto. `engines: node >=22.18.0`                                           |
| UI del spec        | `swagger-ui-express`         | **5.0.1**       | Estancado (2024) pero estable y suficiente                                                  |
| Jobs               | `pg-boss`                    | **12.40.0**     | Sin Redis                                                                                   |
| PDF                | `@react-pdf/renderer`        | **4.9.2**       | —                                                                                           |
| Excel              | `exceljs`                    | **4.4.0**       | Ver riesgo abajo                                                                            |
| Unit / integración | `vitest`                     | **5.1.2**       | Vitest 5. `engines: ^22.12 \|\| ^24 \|\| >=26`                                              |
|                    | `@vitest/coverage-v8`        | **5.1.2**       | Misma línea que vitest, siempre                                                             |
|                    | `@testcontainers/postgresql` | **12.2.2**      | —                                                                                           |
| E2E web            | `@playwright/test`           | **1.65.1**      | —                                                                                           |
| E2E móvil          | Maestro                      | _sin verificar_ | No se distribuye por npm. Confirmar la versión estable en sus releases antes de la Slice 12 |
| Mocks              | `msw`                        | **3.0.8**       | MSW 3                                                                                       |
| Lint / format      | `@biomejs/biome`             | **2.6.9**       | Opción primaria                                                                             |
| Alternativa lint   | `eslint`                     | **10.16.0**     | **ESLint 10**, no 9 como decía el plan                                                      |
|                    | `prettier`                   | **3.10.1**      | Existe `4.0.0-alpha`; no usarlo                                                             |
|                    | `eslint-plugin-drizzle`      | **0.2.3**       | Peer `eslint >=8`, compatible con 10                                                        |
| Logging            | `pino`                       | **10.4.0**      | —                                                                                           |
|                    | `pino-http`                  | **11.0.0**      | —                                                                                           |
| Errores            | `@sentry/nestjs`             | **11.21.0**     | —                                                                                           |
|                    | `@sentry/nextjs`             | **11.21.0**     | —                                                                                           |
| Trazas             | `@opentelemetry/api`         | **1.10.0**      | —                                                                                           |
|                    | `@opentelemetry/sdk-node`    | **0.301.2**     | Pre-1.0: pinear exacto                                                                      |
| Dev mail           | Mailpit                      | _sin verificar_ | Imagen de Docker, no npm                                                                    |

### Incompatibilidades detectadas

Esto es lo más importante de la sección. Apareció al leer las `peerDependencies`, no las versiones sueltas.

#### 1. `nestjs-zod` no soporta NestJS 12 → se cae del stack

```
nestjs-zod@5.6.0   (publicado 2026-11-08, o sea reciente)
  peer @nestjs/common:  ^10.0.0 || ^11.0.0      ← NestJS actual es 12.6.3
  peer @nestjs/swagger: ^7.4.2 || ^8.0.0 || ^11.0.0
```

NestJS está en 12 y `nestjs-zod` sigue declarando soporte hasta 11. No hay ningún `next` ni `beta` que lo corrija: su único prerelease es de agosto de 2025.

`@anatine/zod-nestjs@2.0.12` está peor: declara `@nestjs/common ^7 || ... || ^11` **y** `zod ^3.20.0`, o sea que tampoco soporta Zod 4. Su paquete hermano `@anatine/zod-openapi` no se publica desde abril de 2025. Ambos descartados.

**Qué lo reemplaza:**

| Antes                                  | Ahora                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `nestjs-zod` valida y genera OpenAPI   | `zod-openapi@6.0.3` genera el spec desde los schemas de `packages/contract` (peer `zod ^4.0.0`, publicado 2026-11-24) |
| Pipe de validación del paquete         | Un `ZodValidationPipe` propio de ~20 líneas en `apps/api`, que valida contra `packages/contract`                      |
| `@nestjs/swagger` como fuente del spec | Opcional. Solo si se quiere la UI decorada; el spec sale de `zod-openapi` y se sirve con `swagger-ui-express`         |

Alternativa conservadora a `zod-openapi`: `@asteasolutions/zod-to-openapi@9.1.0`, también con peer `zod ^4.0.0` y más madura (v9), aunque publicada hace más tiempo (2026-07-19).

> Esto **no** invalida la decisión 3 (REST + OpenAPI + cliente generado). Cambia la herramienta que produce el spec, no el estilo de API. `packages/contract` sigue siendo la fuente de verdad y `@hey-api/openapi-ts` sigue consumiendo el `spec.json`.

#### 2. TypeScript 7 es `latest` pero el toolchain no lo declara soportado

```
typescript  latest = 7.0.2   (2026-07-08)   ← el port a Go, ya GA
            6.x    = 6.0.3   (2026-04-16)
            5.x    = 5.9.3   (2025-09-30)

@nestjs/swagger@12.1.3     peer typescript: ^5.5.0 || ^6.0.0    ← ^6 excluye 7
@hey-api/openapi-ts@0.99.0 peer typescript: >=5.5.3 || >=6.0.0  ← admite 7
msw@3.0.8                  peer typescript: >=5.9.x             ← admite 7
```

El que corta es `@nestjs/swagger`: `^6.0.0` significa `>=6 <7`. Como es un peer _opcional_, npm no va a fallar la instalación; simplemente nadie probó esa combinación.

**Decisión: TypeScript 6.0.3.** Es la línea más nueva que el toolchain central declara soportar. TS 7 trae el compilador nativo y es tentador por velocidad, pero estrenarlo en un proyecto con NestJS + Drizzle + Next + hey-api al mismo tiempo es acumular riesgo sin necesidad.

Subir a 7 queda como decisión diferida: se revisa cuando `@nestjs/swagger` declare `^7.0.0`.

### Riesgos de mantenimiento en el stack elegido

Tres paquetes que funcionan pero merecen vigilancia:

| Paquete                      | Situación                                                                                                                                   | Qué hacer                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exceljs@4.4.0`              | Bajo mantenimiento hace años; su tag `beta` es `0.4.8`, o sea que no hay línea de desarrollo activa                                         | Usarlo igual: es estable y hace lo que se necesita. Pero encapsular la generación de Excel detrás de una función propia en `apps/api`, para poder cambiar de librería sin tocar los reportes |
| `@hey-api/openapi-ts@0.99.0` | Pre-1.0 y a punto de cambiar de major                                                                                                       | Pinear la versión exacta (sin `^`) y tratar cada upgrade como una tarea con verificación del cliente generado                                                                                |
| `nativewind@4.2.7`           | Su peer dice `tailwindcss >3.3.0`, que Tailwind 4.3.5 satisface formalmente, pero la línea 4 se diseñó para Tailwind 3. Existe `5.0.0-rc.2` | La decisión es en la Slice 12, no ahora. Verificar ahí la combinación real con Expo SDK 58 + Tailwind 4, y evaluar NativeWind 5 si ya salió de RC                                            |

### Versiones que no hay que usar aunque estén publicadas

Lista explícita, porque un agente de codificación tiende a instalar lo más nuevo que encuentra. Todas son prereleases de paquetes que sí están en el stack:

| Paquete                      | Versión a evitar           | Estado                                              |
| ---------------------------- | -------------------------- | --------------------------------------------------- |
| `typescript`                 | 7.0.2 / 7.1.0-beta         | 7.0.2 es GA pero no soportado por `@nestjs/swagger` |
| `drizzle-orm`, `drizzle-kit` | 1.0.0-rc.6 / 1.0.0-beta.22 | Drizzle 1.0 está en RC                              |
| `drizzle-zod`                | 1.0.0-beta.14              | —                                                   |
| `eslint-plugin-drizzle`      | 1.0.0-rc.5                 | —                                                   |
| `better-auth`                | 1.8.0-beta.12              | —                                                   |
| `next`                       | 16.5.0-rc.1 / canary       | —                                                   |
| `react-native`               | 0.89.0-rc.4                | —                                                   |
| `expo`                       | 59.0.0-canary              | —                                                   |
| `nativewind`                 | 5.0.0-rc.2                 | Revisar en la Slice 12                              |
| `prettier`                   | 4.0.0-alpha.13             | —                                                   |
| `date-fns`                   | 5.0.0-alpha.0              | —                                                   |
| `vitest`                     | 5.2.0-beta.1               | —                                                   |
| `zod`                        | 4.1.13-beta.0 / canary     | —                                                   |
| `turbo`                      | 2.11.14-canary.5           | —                                                   |

### Notas que siguen vigentes

- Better Auth **sí tiene integración para NestJS**: `@thallesp/nestjs-better-auth@2.8.0`, mantenida por la comunidad y documentada por Better Auth. Soporta `@nestjs/core ^11.1.6 || ^12.0.0` y `better-auth >=1.5.0 <2.0.0`; el resto de sus peers son opcionales y no tiene dependencias de runtime. Reemplaza al montaje manual con `toNodeHandler`, que queda como plan B. **Requiere `NestFactory.create(AppModule, { bodyParser: false })`** y reactivar `json()` fuera de `/api/auth`. La configuración detallada de `@thallesp/nestjs-better-auth@2.8.0` vive en `docs/slices/00-esqueleto-caminante.md`.
- El plugin `organization` de Better Auth crea su propia tabla `organization`. **Resuelto: se mantienen separadas**, con `organizations.auth_organization_id` referenciándola 1:1. Mantiene prístina la tabla que genera la CLI y hace seguros los upgrades. Ver `docs/slices/00-esqueleto-caminante.md`.
- El plugin **`bearer`** de Better Auth es el que hace viable el móvil: traduce `Authorization: Bearer <token>` a cookie de sesión del lado del servidor y expone el token en el header `set-auth-token` tras el login.

---

## Estructura del monorepo

```
gestion-comercial/
├── apps/
│   ├── api/            # NestJS. Único proceso que toca Postgres.
│   ├── web/            # Next.js 16 App Router. Cliente puro del API.
│   └── mobile/         # Expo + expo-router. Slice 12.
├── packages/
│   ├── domain/         # TS puro. Cero dependencias de framework.
│   ├── db/             # Esquema Drizzle + migraciones + seed.
│   ├── contract/       # Schemas Zod request/response. Fuente de verdad.
│   ├── copy/           # Glosario y textos de UI. Único lugar donde viven las palabras.
│   ├── api-client/     # Generado desde OpenAPI. No se edita a mano.
│   ├── auth/           # Guards y decoradores Nest sobre Better Auth.
│   ├── ui-web/         # shadcn/ui
│   └── ui-mobile/      # NativeWind
├── infra/
│   ├── compose.yaml
│   └── scripts/
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

### Regla de dependencias

```
domain  ← db ← api
domain  ← contract ← api
                  contract → api (openapi:export) → api-client → web, mobile
                  copy → web, mobile   (sin dependencia de api ni de db)
```

`domain` no depende de nada. `web` y `mobile` no conocen `db`. `api-client` se genera, nunca se edita. `copy` tampoco depende de nada: es el único módulo que contiene las palabras que ve el usuario, y existe separado justamente para que traducir un concepto no sea una decisión que cada pantalla toma por su cuenta.

### Pipeline de Turbo (crítico)

```
contract#build → api#build → api#openapi:export
                                     ↓
                           api-client#generate
                                     ↓
                          web#build     mobile#build
```

Si `api-client#generate` no está en el grafo como dependencia de los builds de los clientes, se desarrolla contra un cliente viejo y el error aparece en runtime, en producción, con plata. Definirlo bien el primer día.

---

## Modelo de datos

### Convenciones transversales

Aplican a **todas** las tablas sin excepción:

| Convención                     | Regla                                                                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clave primaria                 | `id uuid`. Default **`uuidv7()`** en tablas append-only (`ledger_entries`, `payments`, `payment_allocations`, `config_audit_log`, `sales`, `purchases`); **`gen_random_uuid()`** en el resto | PostgreSQL 18 incorpora `uuidv7()`, ordenado por tiempo: evita el _page splitting_ constante que provoca un UUID aleatorio en tablas que solo crecen. En tablas chicas no importa |
| Clave primaria expuesta en URL | `gen_random_uuid()` si el identificador debe ser impredecible (tokens, enlaces de recuperación)                                                                                              | UUIDv7 **filtra el momento de creación** del registro. Para un `id` de venta visible en una URL es irrelevante; para un token, no                                                 |
| Tenancy                        | `organization_id uuid not null` + FK a `organizations`                                                                                                                                       |
| Índices                        | Todo índice de tabla tenant-scoped **arranca** por `organization_id`                                                                                                                         |
| Unicidad                       | Todo `UNIQUE` de negocio **incluye** `organization_id`. Un correlativo es único por empresa, no global                                                                                       |
| Auditoría                      | `created_at timestamptz`, `created_by uuid`, `updated_at timestamptz null`, `updated_by uuid null`                                                                                           |
| Borrado                        | `is_active boolean` o cambio de `status`. Nunca `DELETE` físico de registros con plata                                                                                                       |
| Dinero                         | `numeric(16,2)`                                                                                                                                                                              |
| Tipo de cambio / unitarios     | `numeric(16,4)`                                                                                                                                                                              |
| Moneda                         | `char(3)` ISO 4217 (`PEN`, `USD`)                                                                                                                                                            |
| Momentos reales                | `timestamptz` (UTC)                                                                                                                                                                          |
| Fechas de negocio              | `date` en `America/Lima`, calculadas en el servidor. Nunca las envía el cliente                                                                                                              |
| Enums                          | `pgEnum` de Drizzle, con los códigos SUNAT como valores literales                                                                                                                            |

#### Por qué `America/Lima` importa

UTC−5, **sin horario de verano**. Los correlativos y los cierres de caja se agrupan por fecha local. `created_at` va en UTC (`timestamptz`) y `business_date` va como `date` local derivado en el servidor:

```sql
business_date := (occurred_at AT TIME ZONE 'America/Lima')::date;
```

Mezclar estas dos cosas es el bug silencioso más común: un pago cobrado a las 23:40 de Lima aparece en el cierre del día siguiente si se agrupa por UTC.

#### Dinero: el gotcha de `numeric`

node-postgres devuelve `numeric` como **string**, y Drizzle lo mapea a `string` en TypeScript. Es correcto, pero obliga a una disciplina:

- `packages/domain` exporta un tipo marcado `Money` y helpers construidos sobre `decimal.js`.
- Ningún cálculo de plata se hace con operadores aritméticos nativos de JS.
- Los schemas Zod de entrada aceptan `string` con regex de decimales y lo convierten a `Decimal` en el borde.
- Redondeo: siempre explícito, `ROUND_HALF_EVEN` o `HALF_UP` según el caso, nunca el default implícito.

#### Integridad en la base, no solo en la aplicación

Los invariantes aritméticos van como `CHECK` en Postgres. La validación Zod en el API es la primera línea; el `CHECK` es la que no se puede saltear:

```sql
ALTER TABLE sales ADD CONSTRAINT sales_total_consistent
  CHECK (subtotal - discount_amount + igv_amount + other_taxes_amount = total);
```

---

### Tablas por módulo

#### Identidad y tenancy

```
organizations
  id                    uuid pk
  auth_organization_id  uuid not null unique       -- referencia 1:1 a la tabla `organization` de Better Auth
  legal_name            text not null              -- razón social
  trade_name            text null                  -- nombre comercial
  ruc                   varchar(11) not null unique
  tax_regime            tax_regime not null default 'mype_tributario'
  establishment_code    char(4) not null default '0000'   -- código de establecimiento SUNAT
  economic_activity     text null                  -- CIIU
  address               text null
  phone                 text null
  email                 text null
  logo_url              text null
  default_voucher_type  voucher_type not null default '03'   -- boleta
  is_setup_complete     boolean not null default false       -- el asistente terminó
  is_active             boolean not null default true
  created_at / created_by / updated_at / updated_by

  CHECK (ruc ~ '^(10|15|16|17|20)[0-9]{9}$')
```

`tax_regime` es un enum (`nrus` | `rer` | `mype_tributario` | `general`) aunque hoy esté resuelto en `mype_tributario`: una MYPE que crece cambia de régimen, y eso no debería exigir una migración. El `CHECK` del RUC valida solo la **forma** —prefijo y 11 dígitos—; el dígito verificador mod-11 vive en `packages/domain`, porque un regex no lo expresa. Las dos capas, no una.

`establishment_code` queda reservado en `'0000'` (establecimiento principal). Con un solo local no se usa, pero SUNAT lo exige en el CPE y agregarlo en Slice 13 obligaría a backfill.

`is_setup_complete` es la que habilita o bloquea la aplicación: mientras sea `false`, el sistema muestra el asistente en vez del panel. Es la pieza que hace que el asistente sea una condición de funcionamiento y no una decoración.

Seed con **una sola fila**, creada por el asistente de primera vez. La UI de gestión es la página «Mi empresa». El `organization_id` viaja en todo desde el día 1.

Better Auth aporta sus tablas (`user`, `session`, `account`, `verification`) vía el adaptador de Drizzle, más el plugin `organization` (`organization`, `member`, `invitation`). El primer usuario se crea como owner de la org.

> **Duplicación con Better Auth — resuelta:** el plugin `organization` de Better Auth crea su propia tabla `organization`, que no es lo mismo que `organizations` (la entidad de negocio con RUC, régimen tributario y logo). Se optó por **mantenerlas separadas**: `organizations.auth_organization_id uuid not null unique` referencia 1:1 a la de Better Auth. Motivo de mantenimiento, no de diseño: esa tabla la genera `npx auth generate` y mantenerla prístina hace que los upgrades de Better Auth sean seguros. El `organization_id` que viaja en todas las demás tablas y sobre el que se aplica la RLS sigue siendo el de `organizations`.

#### Configuración de la empresa

Cinco tablas que sostienen el módulo de configuración. Regla de diseño: **tablas tipadas por área**, nunca un `settings(key text, value jsonb)` genérico. Un key-value pierde el tipado, la validación y la capacidad de migrar, y a los seis meses nadie sabe qué claves existen ni cuáles siguen usándose.

```
voucher_series                      -- numeración SUNAT propia: SOLO ventas
  id                     uuid pk
  organization_id        uuid not null
  voucher_type           voucher_type not null
  series                 char(4) not null            -- 'F001' / 'B001'
  numbering_mode         numbering_mode not null     -- 'auto' | 'manual'
  starting_correlativo   integer not null default 1  -- desde dónde arranca la serie
  last_used_correlativo  integer not null default 0  -- último número efectivamente usado
  valid_from             date not null               -- desde cuándo se usó esta serie
  valid_to               date null                   -- hasta cuándo; null = vigente
  is_default             boolean not null default false   -- la que toman los comprobantes nuevos
  external_system        text null                   -- de qué sistema vino («Sistema X», «talonario»)
  notes                  text null
  created_at / created_by / updated_at / updated_by

  UNIQUE (organization_id, voucher_type, series)
  UNIQUE (organization_id, voucher_type) WHERE is_default AND valid_to IS NULL
  CHECK  (last_used_correlativo >= starting_correlativo - 1)
  CHECK  (valid_to IS NULL OR last_used_correlativo >= starting_correlativo - 1)
```

**Regla única, sin ambigüedad:**

```
próximo correlativo = last_used_correlativo + 1
```

Un solo campo y una sola regla. Antes había tres números (`first`, `last`, `current`) y esa es exactamente la forma en que se fabrica un off-by-one: nadie recuerda cuál es "el actual". Ahora:

| Situación                                       | `starting_correlativo` | `last_used_correlativo` | Próximo |
| ----------------------------------------------- | ---------------------- | ----------------------- | ------- |
| Serie nueva desde cero                          | 1                      | 0                       | **1**   |
| Migración desde otro sistema que terminó en 500 | 1                      | 500                     | **501** |
| Después de emitir uno                           | 1                      | 501                     | **502** |

El `CHECK` permite el estado «todavía no se usó ninguno» (`last_used = starting - 1`) y prohíbe retroceder antes del inicio de la serie.

**Esta tabla cubre solo ventas.** En compras la serie es del proveedor, no propia: entra como texto libre en `purchases.series` y la «gestión» es una vista derivada del histórico (series vistas por proveedor, autocompletado, aviso de huecos), no una tabla de configuración. Configurar una lista cerrada de series de compra bloquearía facturas legítimas de proveedores nuevos.

Los dos índices únicos hacen trabajos distintos. El primero impide declarar dos veces la misma serie. El segundo, **parcial**, garantiza una sola serie predeterminada vigente por tipo de comprobante, sin impedir que haya varias cerradas en el histórico.

`numbering_mode` es la columna nueva más importante y existe por el caso real de cambio de sistema:

| Modo     | Cuándo se usa                                                       | Qué hace el sistema                                                                                   |
| -------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `auto`   | Este sistema numera                                                 | Toma `last_used_correlativo + 1` y lo incrementa en la misma transacción                              |
| `manual` | Los comprobantes vienen numerados de otro sistema o de un talonario | El usuario tipea el número; el sistema valida contra el rango declarado y detecta duplicados y huecos |

Una serie cerrada (`valid_to` distinto de null) **sigue aceptando documentos**: es lo que permite cargar un comprobante atrasado del sistema anterior. Solo avisa.

Cuando `numbering_mode = 'auto'`, esta tabla es **la autoridad del correlativo**, no un `SELECT max(correlativo) + 1 FROM sales`. Ese atajo tiene una condición de carrera: dos cajeros confirmando a la vez obtienen el mismo número. La asignación correcta toma la fila con `SELECT ... FOR UPDATE`, incrementa `last_used_correlativo` y escribe el comprobante **en la misma transacción**.

En modo `manual` el contador no se usa para asignar, pero igual conviene mantenerlo actualizado al máximo visto: es lo que alimenta la detección de huecos y el aviso de «fuera del rango declarado».

#### El traspaso entre sistemas

Es el punto donde un error cuesta caro. Si el sistema anterior terminó en `F001-500` y este arranca en `F001-1`, los primeros 500 chocan con comprobantes ya declarados en SUNAT.

**Quién ingresa ese número: el administrador**, en Configuración → Comprobantes, al dar de alta la serie. No es un dato que el desarrollador averigua antes de codificar ni que se hardcodea en el seed: es parte del producto, y cada empresa carga el suyo. El sistema se limita a calcular `próximo = último + 1` y a mostrarlo como «Próximo número: F001-00000501».

Las dos formas reales de traspaso tienen que funcionar:

```
Continuando la numeración:
  Factura  F001   01/2023 ──── 06/2025   manual   «Sistema X»   1 ─ 500    cerrada
  Factura  F001   07/2025 ──── hoy       auto     este sistema  501 ─ …    vigente ★

Reiniciando con serie nueva:
  Factura  F001   01/2023 ──── 06/2025   manual   «Sistema X»   1 ─ 500    cerrada
  Factura  F002   07/2025 ──── hoy       auto     este sistema  1 ─ …      vigente ★
```

Y una tercera que aparece siempre al migrar: **huecos**. El sistema anterior pudo anular comprobantes que nunca se cargaron aquí. Para esos casos existe el comprobante anulado de relleno (`status = 'voided'`, importes en cero, `counterparty_id` nulo), que ocupa el correlativo sin inventar una venta falsa y deja la secuencia completa.

```
tax_rates                           -- tasas nacionales con vigencia
  id                uuid pk
  kind              tax_kind not null             -- 'igv'
  rate              numeric(5,4) not null         -- 0.1800
  valid_from        date not null
  valid_to          date null                     -- null = vigente
  legal_reference   text not null                 -- norma que la establece
  created_at / created_by

  CHECK (valid_to IS NULL OR valid_to >= valid_from)
```

**Sin `organization_id`, y es a propósito.** La tasa de IGV es ley nacional, no un dato de la empresa: dos empresas en el mismo país comparten la misma tasa. La consecuencia es que **la RLS no cubre esta tabla**, y hay que decirlo en vez de dejarlo implícito: la protección aquí es de capa de aplicación —lectura para todos, escritura solo para Administrador, auditada—. Es la excepción al modelo de aislamiento del documento, y `legal_thresholds` la comparte.

```
legal_thresholds                    -- umbrales que cambian por ley
  id                uuid pk
  kind              legal_threshold_kind not null  -- 'banking_law' | 'unidentified_boleta'
  amount            numeric(16,2) not null
  currency          char(3) not null default 'PEN'
  valid_from        date not null
  valid_to          date null
  legal_reference   text not null                  -- 'Ley 28194, mod. Ley 31169'
  created_at / created_by

  CHECK (valid_to IS NULL OR valid_to >= valid_from)
```

`legal_reference` no es decorativo: es lo que se muestra al lado del valor en la interfaz, para que el administrador sepa que no es un número inventado por el sistema.

```
payment_method_configs              -- qué se acepta y en qué orden se ve
  id                  uuid pk
  organization_id     uuid not null
  method              payment_method not null      -- código del catálogo 59
  is_enabled          boolean not null default true
  display_order       integer not null default 100
  requires_reference  boolean not null default false
  label_override      text null                    -- 'Yape', 'Plin'
  created_at / updated_at

  UNIQUE (organization_id, method)
```

`display_order` es la columna que más usabilidad da por línea de código: ordena los botones del flujo de cobrar según lo que el negocio usa realmente. Si el 80% de las ventas entra por Yape, Yape va primero.

`label_override` es **solo de visualización**. El `method` guardado en cada pago sigue siendo el código del catálogo, nunca el texto puesto por el usuario. Si no, un administrador que renombra «Efectivo» a «Plata» rompe la trazabilidad con SUNAT.

```
config_audit_log                    -- append-only, como el ledger
  id                uuid pk
  organization_id   uuid not null
  entity_type       text not null      -- 'organization'|'voucher_series'|'account'|...
  entity_id         uuid not null
  action            audit_action not null   -- 'create'|'update'|'delete'|'revert'
  changes           jsonb not null     -- {"campo": {"old": ..., "new": ...}}
  reason            text null          -- obligatorio en voucher_series y tax_rates
  changed_at        timestamptz not null
  changed_by        uuid not null

  INDEX (organization_id, entity_type, changed_at DESC)
```

Sin `updated_at` ni `updated_by`: es append-only. Cada página de configuración muestra «Cambios recientes» leído de aquí, y la acción `Deshacer` escribe una entrada nueva con `action = 'revert'` —no borra ni modifica la anterior.

#### Snapshot de la tasa en los comprobantes

```
sales     + igv_rate  numeric(5,4) not null default 0.1800
purchases + igv_rate  numeric(5,4) not null default 0.1800
```

Al crear un comprobante, el sistema busca la tasa vigente en `tax_rates` según `issue_date` y la **copia** en la fila. Después, cambiar la configuración no toca los comprobantes existentes: cada uno sigue llevando la tasa con la que se calculó. Es el mismo principio que ya aplica `exchange_rate` con el tipo de cambio.

#### Contrapartes (clientes y proveedores)

Una sola tabla: en una MYPE el mismo sujeto suele comprar y vender.

```
counterparties
  id                uuid pk
  organization_id   uuid not null
  is_customer       boolean not null default false
  is_supplier       boolean not null default false
  document_type     counterparty_document_type not null     -- catálogo 06
  document_number   varchar(20) not null
  legal_name        text not null
  trade_name        text null
  address           text null
  email             text null
  phone             text null
  payment_terms_days integer not null default 0             -- 0 = contado
  is_active         boolean not null default true
  created_at / created_by / updated_at / updated_by

  UNIQUE (organization_id, document_type, document_number)
  CHECK  (is_customer OR is_supplier)
```

#### Cuentas (caja y bancos)

```
accounts
  id                uuid pk
  organization_id   uuid not null
  kind              account_kind not null        -- 'cash_box' | 'bank' | 'wallet' | 'card'
  name              text not null
  bank_name         text null
  account_number    text null
  cci               varchar(20) null             -- Código de Cuenta Interbancario (20 dígitos)
  currency          char(3) not null default 'PEN'
  opening_balance   numeric(16,2) not null default 0
  is_active         boolean not null default true
  created_at / created_by

  UNIQUE (organization_id, name)
```

`cci` es específico de Perú y se usa para transferencias interbancarias. Guardarlo desde el inicio cuesta una columna; pedirlo después cuesta una carga manual de datos.

#### Ledger (el corazón)

Append-only. Sin `updated_at`, sin `updated_by`. Una fila escrita no se modifica jamás.

```
ledger_entries
  id                uuid pk
  organization_id   uuid not null
  account_id        uuid not null references accounts
  direction         ledger_direction not null      -- 'in' | 'out'
  amount            numeric(16,2) not null
  currency          char(3) not null
  occurred_at       timestamptz not null
  business_date     date not null
  source_type       ledger_source_type not null      -- 'payment' | 'cash_session' | 'adjustment' | 'manual'
  source_payment_id      uuid null references payments
  source_cash_session_id uuid null references cash_sessions
  source_adjustment_id   uuid null references cash_adjustments
  idempotency_key   text not null
  note              text null
  created_at        timestamptz not null
  created_by        uuid not null

  UNIQUE (organization_id, idempotency_key)
  INDEX  (organization_id, account_id, business_date)
  INDEX  (organization_id, business_date)
  CHECK  (amount > 0)
  CHECK  (
    (source_type = 'payment'      AND source_payment_id      IS NOT NULL AND source_cash_session_id IS NULL     AND source_adjustment_id IS NULL) OR
    (source_type = 'cash_session' AND source_cash_session_id IS NOT NULL AND source_payment_id      IS NULL     AND source_adjustment_id IS NULL) OR
    (source_type = 'adjustment'   AND source_adjustment_id   IS NOT NULL AND source_payment_id      IS NULL     AND source_cash_session_id IS NULL) OR
    (source_type = 'manual'       AND source_payment_id      IS NULL     AND source_cash_session_id IS NULL     AND source_adjustment_id IS NULL)
  )
```

**Por qué tres FK separadas en vez de un `source_id` polimórfico:** un `source_id` genérico pierde integridad referencial y permite huérfanos silenciosos. Son tres orígenes, no treinta; vale la pena el verbose a cambio de que la base rechace la inconsistencia.

**Saldo de una cuenta:**

```sql
SELECT opening_balance
     + COALESCE(SUM(amount) FILTER (WHERE direction = 'in'),  0)
     - COALESCE(SUM(amount) FILTER (WHERE direction = 'out'), 0) AS balance
FROM accounts a
LEFT JOIN ledger_entries l ON l.account_id = a.id
WHERE a.id = $1
GROUP BY a.id;
```

Si con volumen esto se vuelve lento, se agrega `account_balances` como **cache derivada**, actualizada en la misma transacción con `SELECT ... FOR UPDATE` sobre la cuenta, más un job nocturno de reconciliación que alerte si `cache ≠ SUM(ledger)`. La fuente de verdad sigue siendo el ledger.

**Idempotencia.** El `UNIQUE (organization_id, idempotency_key)` es lo que impide el doble cobro. La app móvil con red mala reintenta; sin esta restricción, cada reintento es un movimiento duplicado. La clave la genera el cliente antes de enviar y se conserva entre reintentos.

#### Caja: sesiones y arqueos

```
cash_sessions
  id                uuid pk
  organization_id   uuid not null
  account_id        uuid not null references accounts
  status            cash_session_status not null default 'open'   -- 'open' | 'closed'
  opened_at         timestamptz not null
  opened_by         uuid not null
  opening_amount    numeric(16,2) not null
  closed_at         timestamptz null
  closed_by         uuid null
  expected_amount   numeric(16,2) null    -- opening + in - out del período
  counted_amount    numeric(16,2) null    -- conteo físico
  difference_amount numeric(16,2) null    -- counted - expected
  denomination_counts jsonb null          -- {"billetes":{"200":2,"100":5,...},"monedas":{...}}
  closing_note      text null
  created_at / updated_at

  UNIQUE (organization_id, account_id) WHERE status = 'open'
```

El **índice único parcial** garantiza una sola caja abierta por cuenta, sin impedir el histórico de cerradas.

El cierre es una operación transaccional que: congela `expected_amount` desde el ledger, recibe el conteo físico, calcula la diferencia, escribe los `cash_adjustments` que correspondan y emite los `ledger_entries` de apertura y cierre. Nada de eso se hace en dos pasos.

```
cash_adjustments
  id                uuid pk
  organization_id   uuid not null
  cash_session_id   uuid not null references cash_sessions
  direction         ledger_direction not null
  amount            numeric(16,2) not null
  reason            text not null
  approved_by       uuid not null
  created_at        timestamptz not null
  created_by        uuid not null
```

Sobrante y faltante se registran aquí, con motivo y aprobador. Nunca se edita el movimiento original.

#### Ventas (cabecera)

```
sales
  id                uuid pk
  organization_id   uuid not null
  internal_number   bigint not null             -- secuencia propia, siempre asignada
  voucher_type      voucher_type not null       -- catálogo 01
  series            char(4) null                -- 'F001' / 'B001'
  correlativo       integer null                -- parte numérica, >= 8 dígitos al mostrar
  issue_date        date not null               -- America/Lima
  counterparty_id   uuid null references counterparties   -- null solo en anulados de relleno
  currency          char(3) not null default 'PEN'
  exchange_rate     numeric(16,4) null          -- obligatorio si currency <> 'PEN'
  subtotal          numeric(16,2) not null      -- valor de venta
  discount_amount   numeric(16,2) not null default 0
  igv_rate          numeric(5,4) not null default 0.1800   -- snapshot de la tasa aplicada
  igv_amount        numeric(16,2) not null
  other_taxes_amount numeric(16,2) not null default 0
  total             numeric(16,2) not null
  status            document_status not null default 'draft'   -- 'draft'|'confirmed'|'voided'
  notes             text null

  -- Origen: quién numeró este comprobante
  origin            document_origin not null default 'this_system'   -- 'this_system' | 'external'

  -- Estado SUNAT. Vivo desde la Slice 4: los históricos vienen emitidos
  sunat_status      sunat_status not null default 'not_applicable'
  cdr_url           text null
  cpe_hash          varchar(64) null
  xml_url           text null
  ose_provider      text null
  sunat_response    jsonb null

  created_at / created_by / updated_at / updated_by

  UNIQUE (organization_id, internal_number)
  UNIQUE (organization_id, voucher_type, series, correlativo)
           WHERE correlativo IS NOT NULL
  CHECK (subtotal - discount_amount + igv_amount + other_taxes_amount = total)
  CHECK (currency = 'PEN' OR exchange_rate IS NOT NULL)
  CHECK (sunat_status = 'not_applicable'
         OR (series IS NOT NULL AND correlativo IS NOT NULL))
  CHECK (status = 'voided' OR counterparty_id IS NOT NULL)
```

**El detalle más importante de todo el esquema:** `series` y `correlativo` son `NULL`ables y el `UNIQUE` es un **índice único parcial**. El `internal_number` se asigna siempre y nunca cambia; la numeración SUNAT es otro asunto.

Esa separación es la que hace barato el caso de cambio de sistema: el usuario puede cargar cualquier numeración histórica sin tocar la secuencia interna, y el sistema sigue teniendo un identificador propio estable aunque la numeración SUNAT se reinicie.

Los dos `CHECK` nuevos cierran dos inconsistencias que antes eran posibles:

- Un comprobante con estado SUNAT distinto de `not_applicable` **tiene** que tener serie y correlativo. No se puede afirmar que SUNAT aceptó un documento sin número.
- Un comprobante que no está anulado **tiene** que tener contraparte. El nulo queda reservado para los anulados de relleno.

**`origin` es el seguro contra la doble emisión.** En Slice 13, cuando este sistema empiece a enviar CPE a SUNAT, el job de emisión debe filtrar por `origin = 'this_system' AND sunat_status = 'not_applicable'`. Los comprobantes del sistema anterior ya están declarados; volver a mandarlos sería un desastre de cumplimiento. Son dos condiciones redundantes a propósito: cualquiera de las dos sola basta para excluirlos, y las dos juntas hacen que un dato mal cargado no provoque un reenvío.

#### Compras (cabecera)

Misma forma que `sales`, con tres asimetrías importantes:

1. **`series` y `correlativo` son `NOT NULL`.** En compras se registra un comprobante que **emitió otro**; siempre se conoce. La numeración propia no aplica y no hay `voucher_series` de compras.
2. **La unicidad incluye al proveedor.** Dos proveedores distintos pueden usar legítimamente la misma serie y el mismo número —cada uno tiene su propia secuencia—, así que `UNIQUE (organization_id, voucher_type, series, correlativo)` **rechazaría una factura válida**. El `UNIQUE` correcto agrega `supplier_id`. Es lo que detecta la factura cargada dos veces, que es el error real, sin bloquear la coincidencia legítima.
3. Campos de régimen y retenciones, reservados:

```
purchases
  ... mismos campos de cabecera que sales ...
  supplier_id           uuid not null references counterparties
  series                char(4) not null          -- NOT NULL aquí
  correlativo           integer not null          -- NOT NULL aquí
  is_credit_fiscal      boolean not null default false
  igv_rate              numeric(5,4) not null default 0.1800   -- snapshot, igual que en sales
  -- Slice 13
  detraccion_amount     numeric(16,2) not null default 0
  detraccion_rate       numeric(5,4) null
  detraccion_bank_account text null               -- cuenta Banco de la Nación
  retencion_amount      numeric(16,2) not null default 0
  percepcion_amount     numeric(16,2) not null default 0
  origin                document_origin not null default 'external'
  sunat_status          sunat_status not null default 'accepted'   -- ya viene emitido por el proveedor

  UNIQUE (organization_id, supplier_id, voucher_type, series, correlativo)
```

`is_credit_fiscal` marca si el IGV de esa compra es usable como crédito fiscal. Depende de que sea factura con RUC de un emisor habido; con cabecera sola se declara manualmente y se valida en Slice 13 contra SUNAT.

**Entrada libre, validación fuerte.** La serie y el correlativo del proveedor no se restringen contra ninguna lista configurada, pero:

| Control        | Comportamiento                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| Duplicado      | Bloqueo duro por el `UNIQUE` con `supplier_id`: «Ya tienes cargada la factura F001-00000450 de este proveedor.» |
| Hueco          | Aviso, no bloqueo: «De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?»                                  |
| Autocompletado | Al cargar el RUC del proveedor, el sistema sugiere las series que ya usó antes                                  |

El duplicado es el control que más vale: al migrar historial es fácil cargar la misma factura dos veces, y eso duplica el crédito fiscal.

#### Pagos

Un comprobante puede pagarse en N cuotas y cada cuota puede recibirse en N parcialidades.

```
payment_obligations            -- cuentas por cobrar (ventas) y por pagar (compras)
  id                uuid pk
  organization_id   uuid not null
  kind              obligation_kind not null      -- 'receivable' | 'payable'
  sale_id           uuid null references sales
  purchase_id       uuid null references purchases
  due_date          date not null
  expected_amount   numeric(16,2) not null
  status            obligation_status not null default 'pending'  -- 'pending'|'partial'|'settled'
  created_at / created_by

  CHECK ((sale_id IS NULL) <> (purchase_id IS NULL))
  CHECK (expected_amount > 0)
```

`overdue` **no es un estado guardado**: se deriva de `due_date < CURRENT_DATE` en la consulta. Guardarlo obliga a un job nocturno que lo actualice y crea una ventana donde el dato es falso.

```
payments
  id                uuid pk
  organization_id   uuid not null
  direction         payment_direction not null    -- 'in' = cobro | 'out' = pago
  kind              obligation_kind not null      -- 'sale' | 'purchase'
  sale_id           uuid null references sales
  purchase_id       uuid null references purchases
  account_id        uuid not null references accounts   -- caja o banco que se mueve
  method            payment_method not null       -- catálogo 59 + billeteras
  reference_number  text null                     -- nro. de operación Yape / transferencia / cheque
  amount            numeric(16,2) not null
  currency          char(3) not null default 'PEN'
  exchange_rate     numeric(16,4) null
  payment_date      date not null                 -- America/Lima
  status            payment_status not null default 'settled'  -- 'settled'|'reversed'
  idempotency_key   text not null
  note              text null
  created_at        timestamptz not null
  created_by        uuid not null

  UNIQUE (organization_id, idempotency_key)
  CHECK ((sale_id IS NULL) <> (purchase_id IS NULL))
  CHECK (amount > 0)
```

`status` no incluye `pending`: un pago pendiente es una `payment_obligation` sin asignar, no un `payment`. Guardar pagos pendientes como pagos crea ambigüedad en el ledger.

```
payment_allocations            -- qué cuota cubre cada pago
  id                uuid pk
  organization_id   uuid not null
  payment_id        uuid not null references payments
  obligation_id     uuid not null references payment_obligations
  allocated_amount  numeric(16,2) not null
  created_at        timestamptz not null

  CHECK (allocated_amount > 0)
```

Invariante: `SUM(payment_allocations.allocated_amount)` de un pago ≤ `payments.amount`, y de una obligación ≤ `obligations.expected_amount`. Ambos como `CHECK` o como trigger.

**Reversión.** Anular un pago es poner `status = 'reversed'`, escribir el `ledger_entry` contrario y deshacer sus `payment_allocations`. Nunca borrar la fila: el historial de quién cobró qué y cuándo es auditable.

---

### Row Level Security

Se activa **desde la Slice 0**, no después.

```sql
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries FORCE ROW LEVEL SECURITY;

CREATE POLICY ledger_org_isolation ON ledger_entries
  USING (organization_id = current_setting('app.organization_id', true)::uuid);
```

La aplicación hace `SET LOCAL app.organization_id = '<uuid>'` al inicio de cada transacción, tomado de la sesión verificada de Better Auth.

**Por qué vale la pena aunque parezca redundante:** la RLS es la única red que atrapa una query escrita a mano que se olvidó el `WHERE organization_id = ...`. Con una sola empresa el riesgo es teórico; el día que haya dos, un olvido filtra datos de un cliente a otro y es indetectable en tests que solo usan una org. Activarla cuesta una tarde ahora; añadirla después implica auditar cada consulta del sistema.

Los tests de Slice 0 deben incluir obligatoriamente un caso con **dos organizaciones y dos usuarios** que intente leer datos cruzados. Con una sola org, la RLS parece funcionar siempre.

---

## Dominio Perú (`packages/domain`)

Código puro, sin framework, cubierto por tests unitarios.

### Catálogos SUNAT

Los valores literales son los códigos del catálogo, no nombres inventados.

**`voucher_type` — Catálogo 01, tipo de comprobante**

| Código | Significado                                     |
| ------ | ----------------------------------------------- |
| `01`   | Factura                                         |
| `03`   | Boleta de Venta                                 |
| `07`   | Nota de Crédito                                 |
| `08`   | Nota de Débito                                  |
| `12`   | Ticket o cinta emitido por máquina registradora |

**`counterparty_document_type` — Catálogo 06, documento de identidad**

| Código | Documento                           | Validación                          |
| ------ | ----------------------------------- | ----------------------------------- |
| `1`    | DNI                                 | 8 dígitos                           |
| `4`    | Carnet de Extranjería               | Alfanumérico                        |
| `6`    | RUC                                 | 11 dígitos + dígito verificador     |
| `7`    | Pasaporte                           | Libre                               |
| `0`    | Doc. Trib. Interior / sin documento | Para ventas menores sin identificar |

**`payment_method` — Catálogo 59, medios de pago**

| Código | Medio                                          |
| ------ | ---------------------------------------------- |
| `001`  | Depósito en cuenta                             |
| `003`  | Transferencia de fondos                        |
| `005`  | Tarjeta de débito                              |
| `006`  | Tarjeta de crédito                             |
| `007`  | Cheque con cláusula "NO NEGOCIABLE"            |
| `008`  | Efectivo, sin obligación de usar medio de pago |
| `009`  | Efectivo, con obligación de usar medio de pago |
| `013`  | Opciones de crédito interno                    |
| `014`  | Otros medios de pago                           |

Más billeteras digitales (**Yape**, **Plin**), que en la práctica son transferencias y necesitan `reference_number` para conciliar.

> **Verificar contra el Anexo 8 / catálogo 59 vigente de SUNAT antes de codificar.** Estos códigos cambian y no se copian de memoria. Mismo criterio para cualquier tabla de este documento que cite un catálogo.

### Validadores

```ts
// RUC: 11 dígitos, prefijo 10/15/16/17/20, DV mod-11
// Factores: [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
isValidRuc(ruc: string): boolean

// DNI: exactamente 8 dígitos
isValidDni(dni: string): boolean

// Serie-correlativo: F001-00000123 / B001-00000123
parseVoucherId(raw: string): { voucherType, series, correlativo }
formatVoucherId(parts): string
```

### Reglas tributarias

```ts
IGV_RATE = 0.18            // 16% IGV + 2% IPM

// Dado el total de una operación gravada:
valorDeVenta(total) = total / 1.18
igvDesdeTotal(total) = total - (total / 1.18)

// Dado el valor de venta:
totalDesdeValor(subtotal) = subtotal * 1.18
```

Todo esto en `Decimal`, nunca en `number`.

### Régimen tributario: MYPE Tributario

Confirmado. Es lo que hace que el resto del documento funcione tal como está escrito.

| Aspecto               | En RMT                                                                           | Consecuencia en el sistema                           |
| --------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------- |
| IGV                   | 18% (16% IGV + 2% IPM)                                                           | La decisión 13 aplica: se tipea el total y se deriva |
| Comprobantes          | Boletas y facturas                                                               | Los dos `voucher_type` activos desde el día 1        |
| Crédito fiscal        | El IGV de las compras sí se usa                                                  | `purchases.is_credit_fiscal` tiene sentido real      |
| Renta                 | Escalonada: tasa reducida sobre las primeras UIT y la general sobre el excedente | Reporte anual, Slice 13                              |
| Pago a cuenta mensual | Porcentaje sobre ingresos brutos, si no se supera el tope vigente                | Reporte mensual simple                               |
| Libros                | Dependen de si los ingresos superan el tope de UIT vigente                       | Se resuelve junto con la Slice 13                    |

Los topes del RMT se expresan en **UIT**, y la UIT cambia cada año. Por eso van en `legal_thresholds` con su vigencia y su norma, no hardcodeados en el código ni en la vista.

Si la empresa crece y pasa a Régimen General, cambia `organizations.tax_regime` y nada más: los comprobantes históricos conservan su `igv_rate` y sus importes. Por eso el régimen es un campo editable y no una constante.

### Reglas de negocio a validar en la aplicación

| Regla                         | Tratamiento                                                                                                                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bancarización** (Ley 28194) | Sobre cierto umbral el pago _debe_ ir por el sistema financiero. La app bloquea "efectivo" por encima de ese monto. **El umbral fue modificado por la Ley 31169: confirmar el vigente antes de hardcodearlo.** |
| **Identificación en boletas** | Bajo cierto monto no se exige identificar al comprador. Confirmar el monto vigente.                                                                                                                            |
| **Tipo de cambio**            | Operaciones en USD usan el tipo de cambio venta SBS de la fecha. Guardar `exchange_rate` en el registro, no recalcularlo después: el histórico tiene que ser reproducible.                                     |

Las tres son valores que cambian por ley. Van en `packages/domain` como constantes nombradas con la fecha de verificación en un comentario, no dispersas en la lógica.

---

## API y contrato

### Reglas

- Prefijo `/api/v1` desde el primer endpoint.
- Errores en `application/problem+json` (RFC 9457) con un sobre estándar, para que web y móvil parseen igual.
- **Paginación por cursor**, no por offset. El offset se rompe cuando los datos cambian entre páginas, y en un listado de pagos eso pasa.
- Idempotencia obligatoria (`Idempotency-Key` header) en todo endpoint que mueva plata: crear pago, anular pago, cerrar caja, registrar ajuste.
- Ninguna respuesta HTML de error: el móvil no puede parsearla.

### Flujo del contrato

```
packages/contract   schemas Zod (fuente de verdad)
      ↓
apps/api            zod-openapi genera OpenAPI 3.1 desde esos schemas
      ↓
pnpm openapi:export    spec.json commiteado (diff visible en PR)
      ↓
packages/api-client    @hey-api/openapi-ts genera cliente tipado
      ↓
apps/web · apps/mobile
```

Commitear `spec.json` hace que el cambio de contrato sea visible como diff en la pull request. Sin eso, un cambio de API pasa desapercibido hasta que rompe el móvil.

### Autenticación

| Cliente       | Mecanismo                                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web (Next.js) | Cookie de sesión de Better Auth, con `trustedOrigins` configurado. En desarrollo, un _rewrite_ de Next hace que el navegador vea mismo origen y evita necesitar HTTPS local |
| Móvil (Expo)  | `Authorization: Bearer <session_token>` traducido por el plugin `bearer`, token en `expo-secure-store`                                                                      |

Montaje en Nest: `AuthModule.forRoot({ auth })` de `@thallesp/nestjs-better-auth@2.8.0`, con `bodyParser: false` obligatorio en `NestFactory.create` y `setGlobalPrefix('api/v1', { exclude: ['api/auth/(.*)'] })`. Detalle paso a paso en `docs/slices/00-esqueleto-caminante.md`.

Las tablas de Better Auth **no se escriben a mano**: se generan con `npx auth@latest generate --adapter drizzle --dialect postgresql`, se versionan en git y no se editan. Para extenderlas se usa `additionalFields` en la configuración.

### Roles (CASL)

| Rol                       | Puede                                                                  | No puede                                                 |
| ------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| **Dueño / Administrador** | Todo, incluyendo anular comprobantes y aprobar ajustes de caja         | —                                                        |
| **Cajero**                | Abrir y cerrar caja, registrar cobros y pagos, ver reportes de su caja | Anular comprobantes, ver bancos, aprobar ajustes de caja |
| **Contador**              | Lectura global + exportar reportes. Sin anular, sin ajustar caja       | Anular, ajustar caja, modificar nada                     |
| **Vendedor**              | Crear ventas y ver las propias                                         | Cerrar caja, anular, ver bancos                          |

Los permisos viven en `packages/auth` como definiciones CASL, no dispersos en decoradores de cada controller.

---

## Reportes

Los que una MYPE pide, en orden de probabilidad:

| Reporte                              | Necesita                                                                                              | Formato          |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------- | ---------------- |
| Resumen de caja diario               | `cash_sessions` + `ledger_entries`                                                                    | Pantalla + PDF   |
| Flujo de efectivo por cuenta         | `ledger_entries` + `accounts`                                                                         | Pantalla + Excel |
| Cuentas por cobrar (aging 30/60/90+) | `payment_obligations` + `payment_allocations`                                                         | Pantalla + Excel |
| Cuentas por pagar (aging)            | Ídem                                                                                                  | Pantalla + Excel |
| Ventas por cliente / período         | `sales` + `counterparties`                                                                            | Pantalla + Excel |
| Compras por proveedor / período      | `purchases` + `counterparties`                                                                        | Pantalla + Excel |
| IGV a pagar                          | `sales.igv_amount` − `purchases.igv_amount WHERE is_credit_fiscal`                                    | Pantalla + PDF   |
| Pago a cuenta de Renta               | Ingresos brutos del mes × 1% (RMT, si los ingresos del ejercicio anterior no superan el tope vigente) | Pantalla + PDF   |
| Estado de resultados simplificado    | Ventas − compras − gastos                                                                             | Pantalla + PDF   |

Los cinco primeros son alcanzables con cabecera sola. El Registro de Ventas (14.1) y el de Compras (8.1) **no**: exigen detalle por ítem y van en la Slice 13.

Exportación con `@react-pdf/renderer` (PDF generado en el servidor) y `exceljs`. Los reportes pesados se encolan con pg-boss en vez de bloquear el request.

---

## Riesgos

| Riesgo                                                  | Impacto                                                                                                          | Mitigación                                                                                                                                    |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Doble registro de pago por reintento del móvil          | Doble cobro real, dinero mal contado                                                                             | `idempotency_key` con `UNIQUE` en la base, no solo validado en la app                                                                         |
| Hueco en el correlativo SUNAT                           | Imposible de corregir sin renumerar comprobantes ya declarados                                                   | `correlativo` nullable + índice único parcial; asignar solo al emitir                                                                         |
| Query que olvida el filtro de organización              | Fuga de datos entre empresas el día que haya más de una                                                          | RLS activa desde la Slice 0 + test con dos organizaciones                                                                                     |
| Cálculo de plata con `number` de JS                     | Centavos perdidos, descuadres en el arqueo                                                                       | Tipo `Money` sobre `decimal.js`; prohibir aritmética nativa por lint                                                                          |
| Agrupar por UTC en vez de fecha local                   | Cierres de caja corridos un día                                                                                  | `business_date` calculado en el servidor, nunca enviado por el cliente                                                                        |
| Saldo como contador mutable                             | Se desincroniza y no es auditable                                                                                | Ledger append-only; saldo derivado por `SUM`                                                                                                  |
| Cliente API desactualizado                              | Errores en runtime en producción                                                                                 | `api-client#generate` en el grafo de Turbo + `spec.json` commiteado                                                                           |
| `numeric` llega como string y se parsea mal             | `NaN` silencioso en un total                                                                                     | Conversión única en el borde con Zod; `Money` opaco                                                                                           |
| Jerga contable filtrada a la interfaz                   | El usuario no entiende, inventa datos o abandona el sistema                                                      | Glosario centralizado en un solo módulo + test que recorre las pantallas buscando términos prohibidos                                         |
| Simplificar el esquema para facilitar la UI             | El sistema queda inútil para declarar impuestos o para una auditoría                                             | Regla de oro: se simplifica la superficie, nunca el modelo de datos                                                                           |
| Panel con mosaicos decorativos                          | La tarea queda fuera de la pantalla y ningún número responde una pregunta                                        | Una tarjeta entra solo si el administrador puede actuar sobre ese número                                                                      |
| Vendedor sin poder recuperarse de un error técnico      | Cobros perdidos o duplicados por miedo a reintentar                                                              | Prevención antes del envío + mensajes que digan si reintentar es seguro                                                                       |
| Mostrar un saldo viejo como actual                      | Decisiones de caja tomadas sobre datos falsos                                                                    | Toda cifra con su hora de corte visible                                                                                                       |
| Perder un cobro por falta de señal en el navegador      | Venta no registrada, caja descuadrada al cierre                                                                  | La PWA encola lo que puede; la clave de idempotencia garantiza que reintentar no duplica; el offline real llega con la app nativa en Slice 12 |
| Diseñar solo para celular o solo para escritorio        | El flujo queda inutilizable en el otro dispositivo, y el vendedor usa cualquiera                                 | Ver la sección «Cualquier dispositivo»: Playwright corre en viewport de celular y de escritorio desde la Slice 0, la primera con interfaz     |
| Tasa de IGV guardada como valor mutable                 | Cuando la ley cambia, todos los comprobantes históricos recalculan mal y nadie se entera hasta una fiscalización | `tax_rates` con vigencia + `igv_rate` copiado en cada comprobante                                                                             |
| Correlativo editado a la ligera                         | Hueco o duplicado en la secuencia que consume SUNAT, incorregible                                                | `voucher_series` como única autoridad, motivo obligatorio, auditado y solo Administrador                                                      |
| Dos usuarios confirmando a la vez                       | Mismo correlativo asignado dos veces                                                                             | `SELECT ... FOR UPDATE` sobre `voucher_series` en la misma transacción, nunca `max() + 1`                                                     |
| Configuración convertida en cajón de sastre             | El administrador no encuentra nada y deja de usar el módulo                                                      | Seis páginas cerradas; lo que no encaja se discute, no se agrega                                                                              |
| Cambio de configuración sin rastro                      | El sistema se comporta raro y nadie sabe qué lo causó                                                            | `config_audit_log` append-only + «Cambios recientes» + botón `Deshacer`                                                                       |
| Reemitir a SUNAT un comprobante ya declarado            | Duplicado ante SUNAT, contingencia tributaria real                                                               | Doble filtro en Slice 13: `origin = 'this_system' AND sunat_status = 'not_applicable'`                                                        |
| `UNIQUE` de compras sin `supplier_id`                   | Rechaza una factura legítima de un segundo proveedor que usa la misma serie y número                             | Unicidad compuesta con el proveedor; el duplicado real se detecta igual                                                                       |
| Traspaso de numeración mal calculado                    | Los primeros comprobantes nuevos chocan con los ya declarados por el sistema anterior                            | El administrador ingresa el último número usado en Configuración y el sistema muestra el próximo como `last_used_correlativo + 1`             |
| Aviso de hueco sin salida                               | El administrador acumula avisos que no puede limpiar y termina ignorándolos todos                                | Opción `[Marcar como anulado]` que ocupa el correlativo con un comprobante en cero                                                            |
| Serie cerrada que sigue aceptando documentos sin avisar | Se carga en la numeración vieja por error                                                                        | Aviso visible, aunque no bloqueo: los atrasados existen                                                                                       |

---

## Decisiones diferidas

Con fecha de resolución, no abiertas indefinidamente:

| Decisión                                                                           | Se resuelve en                                         | Qué hace falta para decidirla                                                                                                                                                |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proveedor OSE vs. SOL API para emisión CPE                                         | Slice 13                                               | Volumen mensual de comprobantes y presupuesto                                                                                                                                |
| Subir de TypeScript 6 a 7                                                          | Cuando `@nestjs/swagger` declare `^7.0.0` en sus peers | Re-verificar con `npm view @nestjs/swagger peerDependencies`. Gana el compilador nativo y su velocidad                                                                       |
| Subir de Drizzle 0.45 a 1.0                                                        | Cuando 1.0 salga de RC y sea `latest`                  | Revisar el changelog por breaking changes en migraciones antes de tocar una base con datos                                                                                   |
| NativeWind 4 → 5                                                                   | Slice 12                                               | Que 5.0.0 salga de RC y se verifique contra Expo SDK 58 + Tailwind 4                                                                                                         |
| Lógica de detracciones, percepciones y retenciones                                 | Slice 13                                               | Estar en RMT no exime: hay que confirmar si los bienes o servicios que se venden están dentro del ámbito de aplicación                                                       |
| Modelo del detalle de ítems y catálogo de productos                                | Slice 13                                               | Definir si hay inventario o solo descripción libre                                                                                                                           |
| Libros electrónicos SLE-PLE                                                        | Slice 13                                               | Depende del detalle de ítems                                                                                                                                                 |
| `account_balances` como cache derivada                                             | Cuando el `SUM` del ledger mida lento                  | Medición real, no suposición                                                                                                                                                 |
| Multi-empresa visible en la UI                                                     | Cuando haya una segunda empresa                        | La base ya está lista; falta la UI                                                                                                                                           |
| Conciliación bancaria automática                                                   | Después de la Slice 10                                 | Disponibilidad de extractos por banco                                                                                                                                        |
| App nativa (Slice 12) vs. quedarse con la PWA                                      | Al terminar la Slice 11                                | **Confirmado que el vendedor usa cualquier dispositivo**, así que la decisión depende solo de si necesita lector de QR, offline real o notificaciones. La PWA cubre el resto |
| Lectura de QR de Yape/Plin y de DNI por cámara                                     | Slice 12                                               | Requiere app nativa; en el navegador no es confiable                                                                                                                         |
| Datos de demostración para la primera carga                                        | Slice 11                                               | Decidir si el administrador aprende con datos de ejemplo etiquetados como tales, o directo con datos reales                                                                  |
| Impresión de boletas en ticketera térmica                                          | Después de la Slice 5                                  | Marca y modelo del hardware del local                                                                                                                                        |
| Reportes de Renta anual y libros según tope de UIT                                 | Slice 13                                               | Los topes se expresan en UIT y cambian cada año                                                                                                                              |
| ~~Unificar `organizations` con la tabla del plugin `organization` de Better Auth~~ | **Resuelto**                                           | Se mantienen separadas: `organizations.auth_organization_id` referencia 1:1. Mantiene prístina la tabla que genera la CLI                                                    |
| Segunda caja o segundo local                                                       | Cuando exista                                          | El esquema ya lo soporta; solo el Resumen del día pasa a llevar un selector de caja                                                                                          |
| Importador CSV o Excel de historial                                                | Si el volumen crece                                    | Confirmado que son decenas y se cargan a mano. Se revisa si aparece una segunda empresa con años de historia                                                                 |
| Recuperar `cdr_url`, `cpe_hash` y `xml_url` de los históricos                      | Probablemente nunca                                    | Pertenecen al sistema anterior. Quedan en `NULL` y el estado SUNAT se carga a mano                                                                                           |

---

## Checklist antes de escribir código

- [x] Confirmada la carpeta destino del proyecto (`gestion-comercial`) y ejecutado `git init`
- [x] Verificada la compatibilidad de Zod: **`drizzle-zod@0.8.3` sí soporta Zod 4** (peer `^3.25 || ^4.0.0`). **`nestjs-zod` y `@anatine/zod-nestjs` quedan fuera**: no soportan NestJS 12. Se reemplazan por `zod-openapi` + `ZodValidationPipe` propio
- [x] Fijadas las versiones de todo el stack contra el registro el 2026-12-01, con las `peerDependencies` leídas. Re-verificar el día de la Slice 0
- [ ] Descargado el catálogo 59 y el catálogo 06 vigentes desde SUNAT, no copiados de este documento
- [ ] Confirmado el umbral vigente de bancarización (Ley 28194 / Ley 31169)
- [ ] Confirmado el monto vigente bajo el cual una boleta no exige identificar al comprador
- [ ] Definidos los roles reales de la MYPE y quién aprueba un ajuste de caja
- [x] Confirmado el **dispositivo principal del vendedor**: cualquiera (celular, tablet o PC). Define toda la web como responsive y PWA-first, y mantiene vigente la Slice 12
- [x] Confirmado cuántas cajas y puntos de venta hay: **una caja, un local**. `cash_sessions` queda como está y el Resumen del día no agrega por ubicación
- [ ] Recorridos los tres flujos (cobrar, cerrar caja, ver resumen) **en papel con el administrador y el vendedor reales** antes de codificar pantallas
- [ ] Confirmadas las palabras que ellos ya usan para caja, fiado y cierre — el glosario se ajusta a su habla, no al revés
- [ ] Confirmado si el vendedor cobra alguna vez **sin señal de internet** — decide si la Slice 12 es necesaria o alcanzaba con la PWA
- [ ] Confirmado si el local tiene ticketera térmica y qué marca y modelo — decide cómo se imprime la boleta
- [x] Confirmado el **régimen tributario**: MYPE Tributario. IGV 18%, boletas y facturas, IGV de compras usable como crédito fiscal
- [x] Confirmado el **setup inicial**: asistente guiado de 5 pasos, armado entre las Slices 1, 2, 5 y 11, no seed manual
- [x] Confirmado que los comprobantes del sistema anterior **sí fueron emitidos a SUNAT**: `sunat_status` se vuelve editable desde la Slice 4 y el campo `origin` distingue los históricos
- [x] Confirmado el **volumen de historial**: decenas, menos de ~100. Se cargan a mano; no se construye importador CSV
- [x] Confirmado el criterio de **compras**: entrada libre con validación fuerte, sin lista de series configurada
- [ ] Confirmado el **valor de la UIT vigente** y los topes del RMT que la usan (pago a cuenta, obligación de libros)
- [x] Resuelto: las series y el último correlativo **los ingresa el administrador** en Configuración → Comprobantes. No es un dato que haya que conseguir antes de codificar, es una función de la Slice 1
- [x] Decidido el nombre del proyecto (`gestion-comercial`) y el prefijo de los paquetes (`@gestion-comercial/domain`, etc.)
- [x] Postgres 18 levantado con `docker compose` y credenciales fuera del repositorio
- [x] Node 24 LTS confirmado en el entorno de todos los que vayan a desarrollar, y `@types/node` pineado a 24.x (no a 26.x, que es el `latest`)

---

## Próximo paso

Documento en revisión por el usuario. No se escribe código hasta que termine.

**Ya no queda ningún dato que bloquee el arranque.** Las series y el último correlativo los ingresa el administrador en la Slice 1; no son un prerrequisito que haya que conseguir antes de codificar. Del checklist solo sigue pendiente el **valor de la UIT vigente**, que afecta únicamente al reporte de pago a cuenta de Renta (Slice 10) y no bloquea nada anterior.

El siguiente paso concreto es ejecutar las slices en `docs/slices/NN-*.md` en orden vertical secuencial (`00` → `11`) hasta completar la Fase Web y luego pasar a producción antes de la Slice 12 (App Móvil).

| Camino                             | Qué produce                                                                                   | Qué hace falta antes                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Descomponer en `docs/slices/`**  | 12 archivos breves y autocontenidos de la Fase Web (`00..11`), uno por misión                 | Nada. Completado en la Etapa 0                                                        |
| **Slice 0 — esqueleto caminante**  | Monorepo funcionando, login y una página protegida                                            | Carpeta destino confirmada en `gestion-comercial/` con `git init` ejecutado           |
| **Mockups de las pantallas clave** | HTML navegable de cobrar, cerrar caja, resumen del día, asistente y línea de tiempo de series | Nada. Sirve para validar con el administrador y el vendedor reales antes de codificar |

Y en paralelo, sin costo: recorrer esos flujos en papel con ellos. Si el glosario no coincide con las palabras que ya usan, se corrige aquí, no después de construir las pantallas.
