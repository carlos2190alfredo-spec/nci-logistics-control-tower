# ADR-054 — Reconstrucción de imágenes (CDR) y liberación sin antivirus

Fecha: 2026-12-05 · Estado: **propuesto en la rama `fase4/image-cdr`, sin fusionar** (cambia un control de seguridad de ADR-011 y la fusión redespliega Production: requiere OK del dueño) · Modifica: ADR-011 (pipeline de cuarentena).

## Contexto
ADR-011 deja todo archivo en cuarentena hasta que ClamAV lo declare limpio (fail closed). En staging el gateway de ClamAV en Fly.io está apagado para no pagar (ADR-036), así que **ninguna foto de evidencia se publica**: queda en `PENDING_SCAN` hasta 7 días y luego se abandona. El dueño pidió una alternativa sin costo mensual. Las opciones gratuitas evaluadas (2026-12-05): VirusTotal (uso no comercial y comparte los archivos), GitHub Actions (sus términos no permiten usarlo como servicio de producción), Oracle Cloud Always Free (viable pero con mantenimiento propio y recuperación de instancias inactivas; queda como opción B para los PDF) y **reconstruir las imágenes dentro de la propia aplicación** (esta decisión).

## Decisiones
1. **Reconstrucción siempre en la subida** (`validateUploadedFile` → `reencodeUploadedImage`, `src/lib/server/image-cdr.ts`): JPEG, PNG y WebP se decodifican a píxeles con sharp/libvips y se vuelven a codificar en el MISMO formato, orientados según su EXIF, **sin metadatos** (EXIF/GPS, ICC, XMP, comentarios, texto PNG), sin bytes pegados detrás de la imagen (archivos políglotas) y solo con el primer cuadro. Límite de entrada 40 MP (bombas de descompresión) y lado mayor de salida 4 096 px. `failOn: "error"`: un archivo truncado, con CRC inválido o que no es lo que dice ser se **rechaza** con «La imagen está dañada o no se pudo leer. Tome otra fotografía.» (400 en la API del conductor, mensaje en el formulario). Esto aplica con o sin interruptor: con el antivirus activo, lo que se escanea y publica ya es la versión reconstruida (defensa en profundidad). Los PDF no se tocan.
2. **Liberación sin antivirus solo con interruptor** `IMAGE_CDR_RELEASE_WITHOUT_AV`, **apagado por defecto** (solo el texto exacto `true` lo enciende). Si el antivirus no responde al `ping` y el interruptor está encendido, una **imagen** se libera así (`releaseImageByCdr` en `file-pipeline.ts`): se lee de cuarentena, **se vuelve a reconstruir en ese momento** (no se confía en que la subida lo hiciera: archivos anteriores a este cambio o subidos en un servidor donde sharp no cargó), se reemplaza el objeto de cuarentena por la versión reconstruida, se registra un `file_scan_events` con veredicto CLEAN, detalle «CDR: imagen reconstruida; antivirus no disponible (ADR-054)» y el motor (`sharp-x/vips-y`), se marca CLEAN (escritura condicionada a `SCANNING`) y se promueve como siempre. Si la reconstrucción falla, vuelve a `PENDING_SCAN` y no se publica.
3. **Los PDF siguen fail closed** siempre: sin antivirus quedan en cuarentena (ADR-011 sin cambios para ellos).
4. **Con antivirus disponible manda el antivirus**; la reconstrucción no lo reemplaza ni se usa como veredicto.
5. **Cron de reintento** (`rescanStuckFiles`): con el interruptor encendido las imágenes atascadas van primero (los PDF, que sin antivirus no avanzan, llenarían el lote de 25 del más viejo al más nuevo) y, tras el primer «antivirus no disponible», no se insiste con los demás PDF del lote. Con el interruptor apagado el comportamiento es el de antes (corta el lote).
6. **Chequeo de salud `image_cdr`** (severidad `warning`, solo en memoria): reconstruye una PNG de 1×1 y muestra el motor en `/platform/system-status`; sirve para confirmar en Vercel que sharp funciona **antes** de encender el interruptor. Si falla, el estado queda DEGRADED, no UNHEALTHY.
7. **Dependencia:** `sharp` 0.34.5 pasa a dependencia directa (ya venía con Next 16 en esa versión exacta; sin segunda copia). Se carga con `import()` dinámico: si no carga, la subida conserva el comportamiento anterior y la liberación sin antivirus no libera nada.

## Qué protege y qué no
- **Protege:** metadatos con datos personales (ubicación GPS de la foto), contenido oculto en la imagen (políglotas, cargas tras el final, texto), imágenes malformadas que buscan fallos de visores, archivos que mienten sobre su tipo, bombas de descompresión.
- **No protege:** un exploit dirigido al propio decodificador de libvips en el servidor (riesgo acotado por el límite de píxeles, un solo cuadro y mantener sharp al día); los PDF; el malware «conocido» que un antivirus reconocería por firma dentro de una imagen (tras reconstruir, esos bytes ya no están: la imagen nueva solo contiene píxeles).
- El veredicto queda auditado (`file_scan_events.detail` y `engine_version`), así que siempre se puede saber qué archivos se liberaron sin antivirus y reescanearlos si se reactiva ClamAV.

## Alternativas descartadas
- *Liberar las imágenes sin reconstruir* (solo validación de tipo): no elimina contenido oculto ni metadatos.
- *Reconstruir también los PDF* (rasterizar o reescribir): pierde texto seleccionable y firmas digitales, y exige un motor de PDF en el servidor; los PDF son pocos (actas) y pueden esperar al antivirus.
- *Interruptor encendido por defecto:* cambiaría un control de seguridad al fusionar sin decisión explícita del dueño.
- *Servicios externos gratuitos (VirusTotal, Actions):* ver Contexto.

## Cómo activarlo (decisión del dueño, después de fusionar)
1. Fusionar (redespliega Production; no requiere migración).
2. Revisar en `/platform/system-status` que `image_cdr` esté HEALTHY en Production.
3. Poner `IMAGE_CDR_RELEASE_WITHOUT_AV=true` en Vercel (Production y Preview) y redesplegar. Para apagarlo, borrar la variable o cambiarla a otro valor.
4. Las fotos atascadas de los últimos 7 días se liberan en la siguiente corrida del cron diario.

## Riesgos / pendiente
- No verificado aún en Vercel (sharp con el runtime de las funciones): lo confirma el paso 2.
- Las fotos se recomprimen (JPEG calidad 85, máximo 4 096 px): más livianas, con una pérdida de calidad mínima; la evidencia de entrega no la necesita.
- Una imagen con un error menor de formato que antes se aceptaba ahora se rechaza al subirla; el conductor ve el motivo y vuelve a tomar la foto. Las fotos de la app pasan por el canvas del navegador (`photo-compress.ts`) y salen válidas.
- Los PDF siguen sin publicarse mientras ClamAV esté apagado (opción B: Oracle Always Free, decisión aparte).
