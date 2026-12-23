# ADR-072: Cambiar unidad o conductor con el viaje ya en ruta

- Estado: aceptada (decisiones de negocio del dueño, 2026-12-23)
- Sin migración.

## Contexto

La asignación solo se permite antes de que el viaje salga (`ASSIGNABLE_TRIP_STATUSES`). Con una avería o un
conductor indispuesto en la vía no había forma de reflejar quién llevaba realmente el viaje.

## Decisión

1. **Cuándo:** de «En camino al origen» a «Entrega en progreso» y «Entrega fallida» (`EXECUTING_TRIP_STATUSES`).
2. **Quién:** propietario, administrador, gerente de operaciones y despachador. Motivo obligatorio e interno.
3. **Qué cambia:** vehículo, equipo o conductor. El viaje **conserva su estado**; el nuevo conductor no reconfirma.
   El cliente no ve motivo ni hito nuevo, y no se le notifica.
4. **Guardas:** las mismas de la asignación (disponibilidad, autorización, mantenimiento, documentos, excepciones),
   ahora en `lib/server/dispatch-gates.ts`, sobre la combinación resultante. El choque de agenda se mide **desde ahora**
   y por el tiempo que le queda al servicio. Bloqueo de filas en el orden viaje → vehículo → equipo → conductor.
5. **Historial:** fila nueva en `TripAssignment` (la anterior queda inactiva; un viaje sin fila la recibe), evento
   «Cambio en ruta: …» interno y auditoría `trip.reassign_in_route`.
6. **Cola sin conexión:** el conductor anterior deja de ver el viaje; sus pasos en cola se rechazan con
   `ASSIGNMENT_CHANGED` («El viaje fue reasignado: este paso no se aplicó»). Los ya aplicados y reenviados responden
   `DUPLICATE`, así que no se duplican.
7. **Fotos del conductor anterior (opción A del dueño: «entran marcadas»):** la ruta de subida las acepta si, y solo
   si: esa persona llevó el viaje y lo perdió **después** de que saliera; misma empresa; no han pasado 72 h; el viaje
   no está cerrado ni cancelado y la entrega no está aprobada; el teléfono declara cuándo tomó la foto
   (`capturedAt`) y qué hora cree que es (`deviceNow`), y corregido el desfase de su reloj la foto es anterior al
   cambio; máximo 20 por viaje y persona. La respuesta no trae ningún dato del viaje. Quien no lo llevó recibe el
   mismo 404 que con un viaje ajeno. Las aceptadas quedan internas, con la marca **«Subida tras el cambio»** y
   auditoría `evidence.late_upload`; entran en la revisión en curso o al enviarla el conductor actual.

## Límite conocido y aceptado

**La hora de la foto no se puede garantizar.** La declara el teléfono. La corrección de desfase arregla un reloj mal
puesto, no una hora falsificada a propósito: alguien que manipule la petición puede hacer pasar por anterior una foto
posterior. Se le explicó al dueño, que eligió aceptar con la marca para que operaciones las revise antes de aprobar.

## Consecuencias

- Los **incidentes** que el conductor anterior tenga en cola también se rechazan (igual que antes en cualquier
  reasignación): no estaba en la decisión del dueño. Si se quieren aceptar, es un cambio aparte.
- El PDF de la prueba de entrega, que descarga el cliente, ahora lleva **solo los eventos visibles para el cliente**.
  Antes imprimía todos, incluidas las notas internas de rechazo de evidencia.
