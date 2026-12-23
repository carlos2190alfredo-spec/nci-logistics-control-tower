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

8. **Incidentes del conductor anterior** (decisión del dueño: «acepta los incidentes igual que las fotos»): el
   incidente que quedó en la cola entra al sincronizar con las mismas reglas del punto 7 (la hora declarada es la de
   encolado, `clientQueuedAt`, corregida con `sentAt`; máximo 20). Queda abierto, marcado **«Subido tras el cambio»**
   (prefijo en la descripción interna, sin columna nueva), no cambia el estado del viaje y la respuesta no trae datos
   suyos. Un teléfono con una versión vieja de la app no envía `sentAt` y su incidente se rechaza.

### Efectos del incidente (decisión del dueño: «Sí, avisar»)

| Efecto de un incidente normal | En uno recibido tras el cambio |
|---|---|
| Aviso interno a operaciones (registro «Incidencia offline …», en «Actividad») | Se crea, y su texto dice que lo reportó el conductor anterior y se subió tras el cambio |
| Mensaje al cliente en su portal | No se publica; se guarda y operaciones lo ve como «sin publicar» |
| Lista y contador de incidencias abiertas | Sí aparece |
| Bloqueo del viaje | Ningún incidente bloquea el viaje |

El aviso se crea una sola vez: un reenvío responde `DUPLICATE` y un incidente rechazado no avisa. La app no tiene
botón para publicar después el mensaje al cliente.

## Límite conocido y aceptado

**La hora de la foto no se puede garantizar.** La declara el teléfono. La corrección de desfase arregla un reloj mal
puesto, no una hora falsificada a propósito: alguien que manipule la petición puede hacer pasar por anterior una foto
posterior. Se le explicó al dueño, que eligió aceptar con la marca para que operaciones las revise antes de aprobar.

## Consecuencias

- El recomendador de conductores cuenta las incidencias de un viaje al conductor **actual**, también las que registró
  el anterior. Separarlo pide guardar quién reportó (migración).
- Si al conductor le quitan el viaje mientras sube la evidencia, su envío no lo mueve y se le avisa que cambió.
- El evento del cambio es interno: no sale en el portal, en el enlace de seguimiento ni en el PDF de entrega (que desde
  el PR #33, COD-10, solo lleva eventos visibles para el cliente; lo cubre `pdf-content.test.ts`).
