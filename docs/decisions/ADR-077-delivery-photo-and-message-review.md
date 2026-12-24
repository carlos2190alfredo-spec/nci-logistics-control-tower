# ADR-077 — Sin foto liberada no se aprueba la entrega, y el mensaje del conductor al cliente se revisa

Fecha: 2026-12-23. Estado: aceptada (decisiones del dueño). Sin migración.

## Contexto
- COD-09: con el antivirus apagado los PDF quedan en cuarentena, y se podía aprobar una entrega sin ningún archivo que
  alguien pudiera abrir.
- El mensaje para el cliente que escribía el conductor en un incidente se publicaba solo en el portal.

## Decisión 1 — Aprobar exige al menos una foto liberada
- «Foto liberada»: documento `image/*` de la prueba (no el POD) que operaciones puede abrir, con la misma regla de
  ADR-059 (`isEvidenceFileReadable`, estado del adjunto por `objectKey`). Un PDF no cuenta, esté liberado o no.
- La regla vive en `approveProofAction`, que es la única vía que lleva un viaje a `EVIDENCE_APPROVED` (las transiciones
  genéricas y la cola offline no llegan a ese estado). Se comprueba antes de generar el POD y otra vez dentro de la
  transacción, por si la foto deja de estar ligada a la prueba mientras tanto.
- La tarjeta del viaje desactiva el botón y explica qué hacer: esperar si la foto sigue en revisión, o rechazar y pedir
  otra foto si no hay ninguna.

## Decisión 2 — El mensaje del conductor queda pendiente de revisión
- Pendiente = `customerMessage` con texto y `visibleToCustomer = false`. No hace falta columna nueva.
- Aplica al rol `DRIVER` en las tres vías (en línea, `offline-sync`, `sync-actions`). Los textos escritos por el resto de
  roles y los automáticos siguen como antes. Los mensajes ya publicados no se tocan.
- Revisan los mismos roles que hacen el seguimiento (propietario, administrador, operaciones y despacho). Seguridad no.
- Publicar (con o sin corrección) y descartar son acciones de servidor acotadas a la empresa de la sesión, condicionadas
  a que el mensaje siga pendiente. Auditoría `incident.message.approve` y `incident.message.discard` con el texto anterior.
  Descartar borra el texto de la incidencia (queda en la auditoría); la incidencia se conserva.
- Aviso: notificación interna sin el texto, fila en «Requiere atención» del Resumen y vista «Por revisar (N)» en
  Incidencias, que incluye las incidencias ya resueltas.

## Consecuencias
- El cliente ya no ve al instante el mensaje del conductor: depende de que operaciones lo revise.
- Los mensajes de incidentes tardíos (ADR-072), que se guardaban sin publicar, ahora aparecen como pendientes.
- Una foto que todavía no estaba liberada al enviar la evidencia no queda enlazada a la prueba salvo que la subida
  llevara su `proofId`; en ese caso operaciones rechaza y pide reenviarla.
- La entrega «Evidencia enviada» de los datos de demostración no tiene foto y ya no se puede aprobar: hay que
  rechazarla y enviarla con foto, o crear una entrega nueva.

## Alternativas descartadas
- Columna `messageReviewStatus`: daría historial en la fila, pero exige migrar Neon; la auditoría ya lo conserva.
- Exigir la foto al enviar la evidencia: bloquearía al conductor sin señal y no cubre la foto que falla después.
