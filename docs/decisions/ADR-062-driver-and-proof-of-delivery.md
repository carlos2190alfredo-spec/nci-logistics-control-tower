# ADR-062 — Conductor y prueba de entrega

Fecha: 2026-12-12 · Estado: **en revisión (rama `fase5/lote3-conductor`)** · **Sin migración** · Sin servicios nuevos.

## Contexto
La auditoría encontró que el flujo del conductor podía detenerse diciendo que todo iba bien, que se podía emitir una prueba de entrega sin firma, que las instrucciones del cliente no llegaban a operaciones, que una foto podía perderse tras un fallo temporal y que una foto rechazada volvía a publicarse.

## Decisión
- **COD-01.** El selector del conductor deriva su valor de las opciones vigentes (`effectiveNextStatus`); el mensaje de éxito dice el estado resultante.
- **COD-04.** El recuadro de firma empieza en blanco y no envía nada sin un trazo. El servidor decodifica el PNG y cuenta píxeles oscuros (`signature-ink.ts`, mínimo 40): un recuadro vacío o con texto tenue se rechaza. El nombre del receptor ya no viene precargado y exige 2 caracteres.
- **COD-03.** Las tarjetas de solicitud y de viaje muestran las instrucciones del cliente. Al responder «Pedir información» se guarda también la pregunta junto a la respuesta.
- **COD-05.** Un recibo de subida `FAILED`, o `PROCESSING` con más de 5 minutos, se reprocesa (reclamo atómico). El cliente no da por subida una respuesta sin adjunto, los fallos de red o 5xx no gastan intentos, las fotos atascadas en `UPLOADING` se recuperan y hay botón «Reintentar».
- **CR-01.** Al rechazar, los archivos de esa evidencia quedan con `rejectedAt` (columna existente) y no se vuelven a ligar; al reenviar solo se ligan fotos del mismo viaje sin rechazar. El archivo no se borra: operaciones lo conserva.

## Límites y pendientes
- Del lote 3 del plan quedan **COD-09, COD-10, CR-02, CR-03, SEG-03, AUTZ-01, AUTZ-02, AUTZ-03 y DB-11**: no se pidieron en esta tanda.
- Un recorrido de «rechazar y reenviar» con fotos en el navegador solo está cubierto por pruebas unitarias, no E2E.
- La firma mide trazos, no identidad: sigue siendo la revisión de operaciones (ADR-059) la que juzga si es la del receptor.
- Antes de usar en real conviene revisar, en solo lectura y con permiso, los POD ya emitidos sin firma y las fotos republicadas.
