# ADR-044 — Posición del conductor al cambiar un viaje de estado (con consentimiento)

Fecha: 2026-12-04 · Estado: **implementado en la rama `feat/fase3-seguimiento-posicion`** (sin fusionar; migración sin aplicar en staging) · El dueño aprobó «construir con consentimiento explícito». **El texto de consentimiento es un borrador: debe revisarlo un profesional legal antes de activar el módulo en una empresa real.**

## Problema
Para resolver reclamos («¿dónde estaba el camión cuando marcó Entregado?») la empresa quiere saber dónde ocurrió cada cambio de estado. La posición de una persona es dato personal (Ley 81 de 2019, Panamá): exige base legítima, finalidad clara, minimización y plazo acotado.

## Decisiones
1. **Una lectura puntual por cambio de estado**, nunca seguimiento continuo ni en segundo plano. El teléfono pide la ubicación (`navigator.geolocation`, una vez) solo cuando el conductor confirma una transición desde la cola offline (`OfflineTransitionButton`, prop `capturePosition`).
2. **Consentimiento explícito, voluntario y revocable.** Tarjeta en la pantalla del conductor (`location-consent`) con el texto versionado (`LOCATION_CONSENT_VERSION = "2026-12-v1"`). Sin consentimiento activo el botón no pide ubicación y el viaje se actualiza igual. Cambiar el texto sube la versión y pide aceptar de nuevo.
3. **Retirar el consentimiento borra** las posiciones ya guardadas de esa cuenta en esa empresa (transacción: marca `revokedAt` + `deleteMany`), y deja de registrar.
4. **Minimización.** Se guardan latitud/longitud redondeadas a 5 decimales (~1 m), precisión entera en metros, hora de captura, viaje, estado y conductor. **Sin** velocidad, rumbo, altitud ni historial continuo.
5. **Validación en servidor** (`normalizePosition`): rangos de latitud/longitud/precisión (también `CHECK` en la base), y `capturedAt` dentro de [encolado − 10 min, encolado + 1 min] y no futuro; una posición mal formada se **descarta sin rechazar la transición** (`.optional().catch(undefined)` en el protocolo, sin subir `OFFLINE_SCHEMA_VERSION`). El servidor además exige consentimiento activo y módulo encendido en el momento de procesar el lote.
6. **Retención 90 días** (`POSITION_RETENTION_DAYS`): la poda de mantenimiento borra lo más antiguo.
7. **Quién la ve:** `tenant.driverPosition.view` = propietario, administrador y gerente de operaciones. **No** despachadores ni clientes. Panel en la tarjeta del viaje (últimas 5 lecturas), módulo `driver_position`, **apagado por defecto**.
8. **Solo la cola offline del conductor captura posición.** El camino web de operaciones (`transitionTripAction`) y la subida de evidencias no leen ubicación.
9. **Permissions-Policy** pasa de `geolocation=()` a `geolocation=(self)` (necesario para pedirla en el propio origen); cámara y micrófono siguen restringidos como antes.
10. **Auditoría** `driver_position.consent.accept|revoke`. Multitenencia: `tenantId` en todas las filas, consultas siempre acotadas por tenant, RLS activado en la migración.

## Alternativas descartadas
- *Seguimiento continuo / mapa en vivo:* desproporcionado para el objetivo y mucho más riesgo legal.
- *Base legítima = contrato laboral (sin consentimiento):* decisión legal que no me corresponde asumir; el consentimiento revocable es la opción más conservadora.
- *Mostrar la posición al cliente final:* descartado; el enlace público (ADR-043) no la expone.

## Riesgos y límites conocidos
- **Pendiente legal:** revisar el texto, la base legítima por empresa y, si aplica, el aviso de privacidad antes de producción real.
- La precisión depende del teléfono; en interiores puede ser mala (se guarda la precisión declarada, sin juzgarla).
- Un conductor con consentimiento sin conexión: la posición viaja dentro del lote offline con su `capturedAt`; si llega tarde fuera de la ventana, se descarta.
- No se verificó en un dispositivo físico; Playwright simula la geolocalización.

## Verificación (local, 2026-12-04)
Unitarias (`driver-position.test.ts`, protocolo, permisos), BD real (lectura ligada al evento solo con módulo y consentimiento, lectura inválida sin bloquear el estado, `CHECK` de rangos, purga por retención, cascada), E2E `TRK-002` (módulo apagado → sin tarjeta; sin consentimiento no se guarda; con consentimiento se guarda 8.98000, -79.52000; el propietario la ve y el despachador no; al retirar se borra). Detalle en `docs/VERIFICATION_LATEST.md`.

## Despliegue (requiere OK del dueño)
Misma migración que ADR-043 (`20261204131432_phase3_tracking_links_and_driver_position`) y mismo orden: respaldo → `pnpm db:deploy` → RLS/harden → verificación → fusión. No activar `driver_position` en una empresa real antes de la revisión legal.

## Revisión independiente (2026-12-04)
Una revisión de seguridad de solo lectura (agente independiente, sin ver mis conclusiones) no halló nada de severidad alta ni media. Se **corrigieron** dos hallazgos bajos, cada uno con prueba de regresión:
- *Posición guardada tras retirar el consentimiento (carrera):* el consentimiento se vuelve a comprobar **dentro** de la transacción con `SELECT … FOR SHARE` sobre su fila; la retirada espera al commit y luego borra, o ya estaba retirada y se omite. Prueba de BD con una retirada en curso (falla sin el arreglo, comprobado por mutación).
- *Ventana temporal basada solo en la hora del teléfono:* `capturedAt` también se acota contra el reloj del servidor (máx. 24 h de antigüedad). Prueba unitaria.

**Residual aceptado (bajo):** `Permissions-Policy: geolocation=(self)` aplica a todo el origen (se podría limitar a la ruta del conductor; el navegador igual pide permiso); `trip_status_positions.driver_id` sin clave foránea (si se borra el conductor, sus posiciones se purgan a los 90 días); no se verificó en la nube que Vercel sobrescriba `x-forwarded-for` (clave del límite de uso público, mismo patrón que el resto de la app).
