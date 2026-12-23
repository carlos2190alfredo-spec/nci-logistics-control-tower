# ADR-070 — Cierre de los pendientes de la auditoría

Fecha: 2026-12-23. Estado: propuesto en PR, sin migración, sin servicios ni costos nuevos.

## Contexto

Tras los 10 lotes quedaban hallazgos parciales y entradas viejas del backlog. Se comprobaron contra el código y se arregló lo que no pedía una decisión del dueño, un costo ni una acción en la nube.

## Decisiones

### Permisos y prueba de entrega
- A «Asignado» solo se llega con «Asignar» (flujo dedicado); el avance genérico lo rechaza (AUTZ-03).
- Cambiar el estado de un viaje exige el segundo factor a propietario y administrador (SEG-05).
- Registrar incidencias: propietario, administrador, operaciones, despacho, el responsable de seguridad y el conductor sobre su viaje sin cerrar (AUTZ-01). Enviar la prueba de entrega: conductor, despacho, gerente de operaciones y propietario (AUTZ-02).
- **Cambio del 2026-12-23 (decisión del dueño):** la primera versión dejó fuera al responsable de seguridad y se le devuelve. Recupera solo el registro, por el formulario y por la cola sin conexión, incluido el mensaje opcional visible al cliente que ese formulario ya tenía. El seguimiento (atender y resolver) sigue sin ser suyo.
- Una evidencia aprobada no se puede reemplazar; envío y aprobación bloquean las mismas filas (DB-11). Una foto rechazada por la limpieza no vuelve a quedar ligada a la prueba (CR-03).

- **Corrección del 2026-12-23:** el arreglo de la firma dañada entregaba a pdfkit un `Buffer` y, el comprobante salía sin la firma («Firma capturada pero no representable»). Ahora recibe un data URL. No lo vio ninguna prueba porque ninguna comprobaba que la firma quedara dibujada (la versión `standalone` de pdfkit falla igual fuera de la app); ahora lo hacen una prueba unitaria y `EVIDENCE-001`. Los comprobantes ya guardados se regeneran con `pnpm pod:regenerate`, que por defecto solo lista.

### Dinero y exportaciones
- Se opera solo en USD; el tipo de una línea lo decide su categoría (FIN-06, FIN-07).
- El CSV escribe las fechas en hora de Panamá (FIN-08). Los PDF usan la misma hora y dicen lo que recortan (FIN-13, COD-10).
- Una marca de facturado se puede anular con motivo, auditada (FIN-09). El costo de mantenimiento se captura al completar (FIN-10). Una línea se puede registrar por la referencia de un viaje que no está en la lista (FIN-11).
- Las exportaciones pasan de 5 000 filas a un 422 explícito en vez de un archivo incompleto (DB-15).
- Contadores de contenedores, carga peligrosa y cumplimiento se calculan sobre todas las filas; la pantalla dibuja 1 000 y lo dice. El semáforo de un viaje ya no ignora documentos a partir del 2 000.

### Cuenta, integraciones y aislamiento
- Contraseña y código sobre la propia cuenta (activar, desactivar o regenerar MFA y revalidar) tienen tope de 10 intentos cada 15 minutos (SEG-07, parte sin migración).
- El correo de restablecimiento se envía después de responder, para que el tiempo no delate si la cuenta existe (SEG-06).
- Configurar, activar y probar integraciones es solo del propietario (AUTZ-04).
- Con Cumplimiento apagado sus excepciones no se pueden aprobar ni revocar, y el resumen no muestra cifras de cumplimiento a quien no puede verlas (AUTZ-07, parte).
- El contexto de la IA filtra las alertas por empresa y cuenta incidencias por conductor (INT-06).
- `%` y `_` escritos en una búsqueda se buscan como texto.

### Rutas
- Los tres puntos de ruta inventados se guardan solo en empresas de demostración (cierra la nota de ADR-058).

## Consecuencias

- Un viaje de una empresa real nace con `routePoints` vacío; el mapa ya solo se mostraba en demos.
- Listados de más de 1 000 filas siguen sin paginar.
- Quedan para el dueño las decisiones listadas en `docs/BACKLOG.md`.
