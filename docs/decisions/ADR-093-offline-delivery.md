# ADR-093: Registrar la entrega sin señal

**Estado:** propuesto en rama, sin migración, sin servicios nuevos
**Fecha:** 2026-12-29
**Contexto:** parte F del plan de plataforma completa. La cola sin señal (ADR-011/066) solo admitía cambios de estado e
incidencias; la entrega (quién recibe, firma, observación y fotos) exigía señal.
**Relacionados:** ADR-012 (fotos en el teléfono), ADR-054 (limpieza de archivos), ADR-066, ADR-071, ADR-072, ADR-082

## Decisiones

1. **Una sola regla para las dos vías.** Las comprobaciones de `submitProofAction` pasan a
   `src/lib/server/proof-submission.ts`. La acción de servidor y `POST /api/t/<empresa>/driver/delivery` la llaman con
   el mismo permiso (`tenant.evidence.submit`), la misma empresa (ruta, sesión y membresía) y el mismo circuito de
   cuarentena y limpieza de archivos.
2. **La pantalla del conductor guarda primero y envía después**, con o sin señal (base IndexedDB `nci-lct-deliveries`,
   una entrega por viaje y sesión). Así un corte a mitad del envío no pierde la firma. La entrega sale cuando ya
   salieron los pasos del viaje y las fotos capturadas.
3. **Sin duplicados.** Cada captura lleva una clave; su recibo va en `offline_command_receipts`
   (`actionType = trip.delivery`). Mientras se procesa queda como `FAILED` + `DELIVERY_IN_PROGRESS` (el enum no tiene
   «en curso»), bajo un candado por viaje, y otra petición espera; a los 5 minutos se da por cortado. Aceptada, la
   misma clave responde `DUPLICATE`. El archivo se guarda con un nombre que depende de la clave, así que un reintento
   reutiliza el ya subido. La misma clave con otros datos se rechaza y se audita (`offline.payload_tampered`).
4. **Lo guardado no pisa lo que llegó antes.** Si el viaje ya tiene una entrega en revisión, la encolada se rechaza
   (`ALREADY_SUBMITTED`), aunque con señal se permite reenviar como hasta ahora.
5. **El rechazo se ve y no borra lo capturado.** Viaje cancelado, reasignado, ya entregado o con la salida frenada
   (ADR-087): queda en «Entregas en este teléfono», con el motivo, «Volver a intentar» y «Descartar». Los errores que
   se corrigen en el formulario (nombre, firma, archivo) no dejan nada guardado. Si fallan fotos capturadas, el
   conductor decide reintentar o enviar sin ellas.
6. **Hora de entrega.** Si pasó más de un minuto entre capturar y enviar (y menos de 7 días), `delivered_at` es la hora
   del servidor menos ese lapso, medido con el reloj del teléfono en ambos extremos.
7. **Privacidad en el teléfono.** La entrega se borra al aceptarse, al cerrar sesión y a los 7 días (nunca más que sus
   fotos). Si entra **otra persona**, se borran las entregas y las fotos sin enviar de la anterior; queda solo un aviso
   con viaje y fecha. Esto cambia ADR-066, que dejaba las fotos ajenas en el teléfono hasta que caducaran.
8. **Límites:** 10 entregas sin resolver por sesión, firma de 400 KB, archivo de 3 MB, 50 fotos (ADR-012). Sin espacio
   en el teléfono se dice, y con señal se envía sin guardar. La ruta lee el cuerpo con tope, traiga o no
   `Content-Length`.
9. **Copia sin señal del viaje (amplía ADR-071):** añade contenedor, sello y booking y, en carga peligrosa, producto,
   número ONU, clase, contactos de emergencia, ruta y horario autorizados, y si la salida está frenada. Mismas reglas
   de borrado. La pantalla sin señal avisa también de entregas guardadas. `CACHE_VERSION` sube a `nci-lct-v7`.
10. **Quién la capturó.** El envío lleva el usuario que la guardó; si la sesión es de otro (una pestaña abierta mientras
    otra persona entró), se responde `409 SESSION_MISMATCH` y lo guardado no se toca. Es una comprobación: la
    autorización sigue saliendo de la sesión.

## Límites

- La entrega se captura en la pantalla «Mis viajes» **ya cargada**. La que aparece al abrir la app sin señal sigue
  siendo de solo lectura (ADR-071).
- Se envía con la app abierta; no hay envío en segundo plano.
- La firma guardada no va cifrada: quien tenga el teléfono desbloqueado puede leer el almacenamiento del navegador.
- Las entregas de la misma persona en otra empresa no se borran al cambiar de empresa.
- La falta de señal no se probó en un teléfono real.
