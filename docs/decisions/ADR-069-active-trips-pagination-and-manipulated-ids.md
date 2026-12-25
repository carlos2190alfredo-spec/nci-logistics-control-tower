# ADR-069: viajes activos por páginas e ids manipulados en formularios

Fecha: 2026-12-23. Estado: propuesto (rama `claude/viajes-activos-paginados`). Sin migración ni cambios en la nube.

## Contexto

Quedaban dos restos de la auditoría. La pantalla de viajes activos era la única lista grande sin paginar (unos 600 ms y
un HTML muy pesado con 500 viajes abiertos). Y un formulario enviado con un id cambiado en el navegador llegaba a una
consulta sobre una columna `uuid` o a un `…OrThrow`, y acababa en la pantalla de error genérico (CR-06, COD-22).

## Decisión

### Viajes activos

- **Misma regla que ADR-065.** 20 por página, contados en el servidor, con el total real; una página fuera de rango
  muestra la última. Orden estable: fecha programada y, a igualdad, id. El filtro por fase se conserva al paginar.
- Elegibilidad, seguimiento y posiciones se calculan solo para los viajes de la página.
- **Enlaces directos.** `?viaje=<id>` y `?creado=<referencia>` abren la página donde está ese viaje. La búsqueda se hace
  siempre dentro de la empresa y la fase de la sesión; un valor inválido o ajeno muestra la primera página y no dice
  nada. La búsqueda global y «Atención» enlazan con `viaje`.
- **Tablero.** Cada columna muestra su total real y sus primeros 20; el resto se abre con «Ver N más en la lista». Como el
  tope de la columna es el tamaño de página, una tarjeta del tablero siempre está en la página 1 de su fase.
- La pantalla Resumen sigue leyendo todos los viajes abiertos: queda fuera de este cambio.

### Ids manipulados

- **Un id con forma inválida se trata como uno inexistente.** `toRecordId` (`lib/ids.ts`) lo cambia por el UUID nulo antes
  de consultar, así que sigue el mismo camino, ya acotado por empresa, que un id que no existe.
- **Un solo mensaje para tres casos** (mal formado, inexistente, de otra empresa): «… no existe» o «… no existe en su
  empresa». No se puede saber por la respuesta si el registro existe en otra empresa.
- Las acciones que lanzaban o no decían nada devuelven `ActionResult` y sus formularios usan `ActionForm`/`ServerForm`:
  el mensaje sale en el propio formulario y no se pierde lo escrito.
- Las acciones de fila que ya contestaban con un aviso en la página siguiente (activar o inactivar cliente, lugar,
  servicio, unidad o acceso al portal) siguen así.

## Consecuencias y límites

- Si un viaje se reprograma muy lejos puede pasar a otra página; el mensaje de confirmación desaparece con la tarjeta.
- Un enlace con `#trip-…` abierto en frío no siempre desplaza la pantalla hasta la tarjeta (ya pasaba antes); la página
  correcta sí se abre, y la navegación desde la búsqueda sí desplaza.
- Un id que cambia de empresa a mitad de sesión o una tarjeta vieja siguen mostrando el mismo mensaje de «no existe».

## Addendum 2026-12-23: contenedores, carga peligrosa y cumplimiento

Las tres listas que quedaban sin paginar (dibujaban hasta 1 000 filas, `LIST_CAP`) siguen la misma regla: 20 por
página, contadas en el servidor, total real, una página fuera de rango muestra la última y el orden se desempata por
id. Sin migración. `LIST_CAP` se eliminó.

- **Contadores.** Son de toda la empresa. Contenedores: total por `count` y, de los abiertos, solo las columnas de sus
  relojes (el riesgo se calcula). Carga peligrosa: agregados en la base. Cumplimiento: se leen de todos los documentos
  solo las columnas que deciden el estado; las filas completas se piden solo para la página. El Resumen usa las
  mismas funciones de conteo.
- **Acciones de cumplimiento.** «Reemplazado» sigue ofreciéndose aunque el documento vigente esté en otra página.
- **Sin cambios.** Los CSV de contenedores y carga peligrosa (hasta 5 000, con rechazo si hay más) y el PDF de
  cumplimiento siguen completos. Ninguna de las tres pantallas tenía filtros.
- **Límite.** Un documento de cumplimiento recién registrado queda en la posición que le da su vencimiento, que puede
  ser otra página; las tres listas no tienen buscador.

## Addendum 2026-12-25: cumplimiento cuenta en la base

Sustituye, solo para cumplimiento, la frase «se leen de todos los documentos solo las columnas que deciden el estado».
Sin migración y sin cambios en lo que se ve.

- **Cifras y semáforo.** Una sola consulta agrupa en PostgreSQL por estado efectivo y por «bloquea despacho»
  (`getComplianceTotals`). La usan la pantalla de Cumplimiento y el panel de inicio. De la tabla solo salen las
  20 filas de la página; el orden ya lo daba la base.
- **Regla repetida.** El estado efectivo (ADR-064, días de calendario de Panamá) está ahora en TypeScript
  (`computeExpiry` + `reconcileStatus`) y en SQL. El semáforo sigue en un solo sitio (`summarizeTallies`).
  `tests/db/compliance-totals.db.test.ts` compara ambos cálculos sobre todos los estados, fechas en los bordes y
  ventanas de aviso: quien cambie la regla cambia las dos.
- **«Reemplazado».** Se consulta solo para las entidades de la página, sin distinguir mayúsculas.
- **Aislamiento.** La consulta filtra por la empresa resuelta en el servidor; hay pruebas con dos empresas.
- **Sin cambiar.** El PDF y el semáforo de cada viaje siguen leyendo los documentos completos de la empresa.
