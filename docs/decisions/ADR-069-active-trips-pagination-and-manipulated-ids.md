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
