# ADR-059 — Operaciones ve la evidencia antes de aprobarla

Fecha: 2026-12-07 · Estado: **fusionado a `main` (PR #19, `4e741c7`, 2026-12-07)** · Sin migración · Sin servicios nuevos ni costos.

## Contexto
La tarjeta del viaje solo mostraba el nombre de cada archivo. Quien aprobaba la evidencia (y publicaba el POD al cliente) no podía ver las fotos, la firma ni la observación: la única descarga estaba en el portal del cliente, y solo después de aprobar.

## Decisión
- Permiso nuevo `tenant.evidence.view`: propietario, administrador y gerente de operaciones (mismo conjunto que la posición del conductor). Despachador, seguridad, conductor y clientes no abren archivos desde el centro de control: son fotos y firmas de terceros. Aprobar y rechazar no cambia (propietario y gerente de operaciones).
- Ruta `GET /api/t/<slug>/evidence/<documentId>`: tenant resuelto en el servidor, solo documentos ligados a una prueba de entrega de ese tenant, límite de 60 por minuto, auditoría `evidence.view`, URL firmada de 60 s. Fotos en el navegador (`inline`); PDF como descarga.
- Falla cerrado (`isEvidenceFileReadable`): un archivo con `FileAttachment` solo se abre si está `AVAILABLE`; sin él, solo el POD del servidor o filas heredadas sin autor (ADR-013).
- Tarjeta del viaje: «Ver foto» / «Descargar» por archivo, observación del conductor (visible para todo el centro de control, como el nombre del receptor) y firma del receptor mientras la prueba está pendiente de revisión.

## Alternativas descartadas
- Miniaturas en la tarjeta: la política CSP solo admite imágenes del propio origen; habría que pasar los bytes por la app o abrir la CSP, y cargaría archivos (y auditoría) en cada visita a Viajes.
- Reutilizar la ruta del portal: sus reglas (solo `CUSTOMER_VISIBLE` y aprobado) son justo las que no sirven para revisar.

## Límites
- Solo viajes activos: el historial de viajes cerrados no ofrece la evidencia.
- No se exige abrir los archivos para aprobar.
- Hallazgo previo, corregido el 2026-12-07 (ver addendum): en el portal, el enlace del POD dentro de «Documentos autorizados» respondía 403.

## Addendum 2026-12-07 — POD en «Documentos autorizados»
Fusionado a `main` el 2026-12-08 (PR #20, `64550a5`).

La ruta del portal `documents/` bloqueaba todo archivo con autor y sin `FileAttachment`; el POD lo genera el servidor, no pasa por el antivirus y registra como autor a quien aprueba. Ahora esa ruta aplica la misma excepción que la de operaciones (`isPodObjectKey`). No cambia nada más: solo documentos `CUSTOMER_VISIBLE` de la propia cuenta con la prueba aprobada, y un archivo con `FileAttachment` sigue exigiendo `AVAILABLE`. Cubierto por `EVIDENCE-004`.
