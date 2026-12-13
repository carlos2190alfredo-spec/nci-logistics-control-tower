# ADR-065: portal y operación diaria (lote 6)

Fecha: 2026-12-13. Estado: propuesto (rama `fase5/lote6-portal`). Una migración aditiva, aplicada solo en la base local.

## Contexto

El portal cortaba las listas (10 viajes, 10 solicitudes, 8 incidencias, 9 documentos) y contaba sobre la lista cortada:
un cliente con más historia no llegaba a su POD antiguo (DB-03). El historial y las incidencias de operaciones tenían el
mismo defecto, y el historial no enlazaba la evidencia. Once formularios lanzaban excepción ante un dato inválido: página
de error genérica y lo escrito perdido (UI-07, COD-19). Las tarjetas de viaje y solicitud borraban lo escrito al
rechazar (CR-02). Las acciones delicadas iban con un toque (UI-08). No se podía reprogramar un viaje (COD-12) ni
atender o resolver una incidencia (COD-18), y el portal exigía datos de contenedor para cualquier servicio (COD-17).

## Decisión

- **Listas sin topes.** Cada lista se pagina en el servidor con `count()` propio y el total mostrado es el real. En el
  portal cada lista tiene su parámetro (`solicitudes`, `servicios`, `incidencias`, `documentos`) y cambiar una conserva
  las otras. «Avance autorizado» se consulta aparte, no depende de la página. El historial se busca por referencia (`?q=`)
  y enlaza la evidencia por la ruta auditada, solo para los roles con `tenant.evidence.view`.
- **Un solo patrón de formulario.** Las acciones devuelven `ActionResult`, validan con `parseForm` y los formularios usan
  `ServerForm`. Los mensajes viven en `lib/server/form-schemas.ts`. Las referencias repetidas (contenedor, carga
  peligrosa, identificador de empresa) se dicen junto al campo. `ActionForm` pasa a ser un `ServerForm` sin reseteo.
- **Confirmación en línea** (`ConfirmSubmit`) en suspender y archivar empresa, desactivar usuario, revocar excepción,
  revocar enlace de seguimiento, borrar excepción de agenda, cerrar todas las sesiones y cancelar un viaje o una
  solicitud. Las demás excepciones del viaje (entrega fallida, reintento) se envían directamente.

Las cuatro siguientes las decidió el dueño el 2026-12-13, según la propuesta de la sesión:

- **Incidencias** (COD-18). Abierta → En atención → Resuelta, o directo a Resuelta; con nota obligatoria e interna. La
  marcan propietario, administrador, gerente de operaciones y despachador. El cliente solo ve el estado. La nota vive en
  `incidents.resolution` (la última; las anteriores quedan en la auditoría). Las resueltas tienen su pestaña.
- **Contenedor por servicio** (COD-17). `service_types.requires_container_data`, marcada solo en «Transporte de
  contenedor» y «Retorno de contenedor vacío»; los tipos propios nacen sin marcar y se cambian en Servicios. El servidor
  decide qué es obligatorio; el portal oculta el bloque con CSS. Sin la marca no se guarda ningún dato de contenedor.
- **Reprogramar** (COD-12). Solo la fecha, antes de salir al origen y tras una entrega fallida; motivo obligatorio e
  interno; despachador, gerente, propietario y administrador. Vuelve a revisar los choques de agenda con las mismas filas
  bloqueadas que la asignación (consulta compartida en `lib/server/resource-conflicts.ts`). El cliente ve un hito con la
  fecha nueva y recibe el aviso del portal.

## Cambios de comportamiento

- Tras registrar en la misma pantalla (solicitud del portal, documento, excepción, cargo, línea financiera, carga
  peligrosa) se muestra el mensaje y el formulario se vacía, en vez de redirigir.
- La casilla «Facturable al cliente» desmarcada ahora guarda `billable = false` (finanzas y cargos de contenedor). Antes
  se guardaba siempre `true`: una casilla desmarcada no llega en el formulario y la comparación con `"off"` no la veía.
  Las filas ya guardadas no se tocan.
- La búsqueda global lleva un viaje cerrado al historial filtrado por su referencia.

## Consecuencias y límites

- **Antes de fusionar** hay que aplicar `20261213000000_service_type_container_data` en la nube (con aprobación del
  dueño): el código nuevo lee la columna y sin ella fallan el portal y las pantallas de viajes.
- Al reprogramar se conservan estado, conductor y unidad: no se le vuelve a pedir confirmación al conductor. Se borra la
  hora estimada de llegada, que correspondía a la fecha anterior. Tampoco se repiten las revisiones de mantenimiento y
  documentos, que se hicieron al asignar y se repiten si se reasigna.
- La fecha nueva debe ser futura.
- El enlace público de seguimiento ya no muestra un hito cuando un evento no cambia el estado (reprogramación y también
  reasignación, que antes repetía «Unidad asignada»).
- La etiqueta «En gestión» de las incidencias pasa a llamarse «En atención».
- Rechazar una solicitud desde operaciones sigue sin pedir confirmación: no estaba entre las acciones decididas.
