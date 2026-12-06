# ADR-055 — Hallazgos de interfaz del recorrido en Production (tildes, fechas, estado de archivos, precarga)

Fecha: 2026-12-05 · Estado: **implementado en la rama `fase4/ui-hallazgos`; sin fusionar (el dueño decide, porque fusionar redespliega Production)** · Sin migración.

## Contexto
El recorrido con sesión en Production (2026-12-05, `VERIFICATION_LATEST.md`) encontró cuatro defectos de interfaz y el dueño pidió corregirlos («Sí, corregir»): textos sin tilde ni eñe, fechas en formato mes/día, el propietario no ve en qué estado quedó el archivo de una evidencia y precarga excesiva de variantes de `/trips`.

## Decisiones
1. **Tildes y eñes.** Se corrigen los textos visibles en español: contenido JSX, atributos de texto (`label`, `placeholder`, `title`, `aria-label`, `summary`, `brandName`…) y cadenas de mensajes, títulos de metadatos, menús y correos. La edición se hizo con el compilador de TypeScript sobre literales concretos (no con búsqueda y reemplazo sobre el archivo) y con un diccionario cerrado de palabras, para no tocar identificadores. **No se cambian** los valores que el programa usa como clave o formato: enumeraciones (`VEHICULO`, `CODIGO`, `IMPORTACION`…), el alcance `VEHICULO:CODIGO` que el usuario escribe en cumplimiento, parámetros de URL (`?vista=vehiculos`), encabezados de las exportaciones CSV (contrato de datos), nombres de archivo ni los datos de ejemplo (`Cliente Portuario Panama`). Las pruebas que buscaban el texto antiguo se actualizaron al nuevo.
2. **Fechas.** `formatDate` deja de usar `dateStyle: "medium"`: con `es-PA` el ICU de Node lo escribe mes/día (`11/13/2026`). Ahora usa opciones explícitas (día numérico, mes abreviado, año, hora) y **siempre la zona de Panamá**: el servidor corre en UTC y sin zona mostraba la hora equivocada. Se añade `formatDay` (solo el día). Resultado: «13 nov 2026, 4:18 a. m.». Los números formateados con `toLocaleString` (kilómetros, conteos) no se tocaron. `src/lib/utils.test.ts` fija el formato y el cruce de medianoche de Panamá.
3. **Estado del archivo de evidencia para el propietario.** El centro de control (`/trips`) solo mostraba los documentos ya publicados; un archivo que sigue en cuarentena o rechazado (p. ej. un PDF sin antivirus, o una foto antes de liberarse) no aparecía y parecía que la evidencia no tenía archivo. `getTenantActiveTrips` ahora trae los `fileAttachments` del viaje (solo `id`, `filename`, `status`, `proofId`; nunca el detalle del escaneo) y la tarjeta del viaje muestra, dentro de «Evidencia de entrega», los archivos de esa evidencia que **aún no están disponibles** con su estado (`fileStatusLabel` / `fileStatusTone`, que estaban definidos sin uso). Los disponibles siguen apareciendo como documentos. El filtro es por el `proofId` de la evidencia del viaje del mismo tenant (la consulta ya está acotada por `tenantId`).
4. **Precarga.** Las fases de despacho (siete enlaces), el selector Lista/Tablero y los enlaces del tablero llevan `prefetch={false}`: cada variante de `/trips` es una página dinámica con consultas pesadas y Next precargaba todas a la vez (decenas de peticiones `_rsc` por visita). La navegación sigue siendo por enlaces normales (funciona sin JavaScript); solo se pierde la carga anticipada.

## No incluido (queda en el backlog)
- **Descargar el archivo desde el centro de control.** Hoy solo el portal del cliente tiene ruta de descarga; dársela al propietario exige decidir permisos por rol y cubrir el aislamiento por tenant con pruebas propias. Se registra como pendiente.
- Los botones «Asignar»/«Avanzar» que a veces quedan cargando en Chrome: no se pudo reproducir sin un clic humano; los datos sí se guardan.
- Palabras sueltas con tilde que el diccionario no cubre (se corrigen al tocarlas).

## Verificación
Ver `VERIFICATION_LATEST.md` (2026-12-05, hallazgos de interfaz).
