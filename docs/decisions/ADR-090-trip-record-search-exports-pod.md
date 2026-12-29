# ADR-090 — Ficha del viaje, buscadores, descargas y comprobante de entrega

Fecha: 2026-12-29. Estado: aceptado (en rama, sin fusionar). Sin migración (usa la de ADR-087), sin variables ni dependencias nuevas.

## Contexto

Un viaje cerrado o cancelado no tenía pantalla propia, las listas no se podían buscar, las descargas traían pocas columnas y sin periodo, y el comprobante de entrega no llevaba fotos, placa ni datos de la empresa.

## Decisión

### Ficha y búsqueda

- `trips/[tripId]` sirve para cualquier estado. Cada bloque se consulta solo si el rol tiene el permiso de su pantalla y el módulo está encendido e incluido en el plan.
- La búsqueda global lleva todo viaje a su ficha (antes, el activo abría su tarjeta); desde la ficha hay un enlace a Viajes activos. Incluye contenedores para quien los ve.
- Los buscadores de las listas van en la URL (`q`). Las cifras de cabecera siguen siendo de toda la empresa.

### Descargas

- Los filtros van en la URL y las fechas son días de Panamá, como el periodo de Rentabilidad (ADR-047). Un filtro que no se entiende devuelve 400: nunca se entrega más de lo pedido.
- Más de 5000 filas devuelve 422: nunca se entrega una parte como si fuera el total.
- Cada descarga exige el permiso y el módulo de su pantalla. La actividad de la empresa se descarga sin los valores anteriores y nuevos.
- En el CSV de viajes, «Vehículo» pasa a ser el código y la placa va en su propia columna.

### Comprobante de entrega

- Lleva como máximo 6 fotos, solo las de esa entrega que se publican al cliente y cuyo archivo está liberado. Se reconstruyen a 1200 px en JPEG, sin metadatos.
- Una foto que no se puede leer no impide aprobar: el documento lo dice.
- Razón social, RUC, teléfono y dirección se editan en Configuración en todos los planes.
- Los comprobantes ya generados no cambian.

### Cargo de contenedor en disputa

- `DISPUTADO` no cambia montos ni las líneas ya pasadas al viaje. Mientras dure no se cierra, no se anula y no se pasa al viaje.
- Al resolverla el cargo vuelve al estado que tenía, tomado de la auditoría de la disputa. Cambiar el monto o anular son pasos posteriores.
