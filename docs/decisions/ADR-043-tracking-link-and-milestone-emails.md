# ADR-043 — Enlace de seguimiento para el cliente final y correos de hitos

Fecha: 2026-12-04 · Estado: **implementado en la rama `feat/fase3-seguimiento-posicion`** (sin fusionar; migración sin aplicar en staging) · Contexto: Fase 3 del plan de producto; propuesta de valor sectorial (ADR-040). El dueño aprobó construirlo, **apagado por defecto**.

## Problema
El cliente final de una empresa de transporte (quien espera la carga) llama o escribe para saber «¿dónde va mi viaje?». El portal cliente ya existe, pero exige cuenta. Una empresa pequeña quiere dar una respuesta sin crear usuarios.

## Decisiones
1. **Enlace secreto de solo lectura** `/seguimiento/<token>`, sin cuenta. Lo crea quien tenga `tenant.tracking.manage` (propietario, administrador, gerente de operaciones, despachador) desde el viaje, con correo opcional del destinatario.
2. **Token opaco y solo su hash.** `createOpaqueToken()` (32 bytes, base64url) y `hashToken` (sha256); en base de datos solo vive `tokenHash` (único). El enlace completo se muestra una sola vez al crearlo y se envía en el primer correo. Consecuencia aceptada: los correos de hitos **no pueden repetir el enlace** (no se puede reconstruir); remiten al primer correo.
3. **Vigencia y límites.** 30 días (`TRACKING_TTL_DAYS`); máximo 5 enlaces activos por viaje; no se crean para viajes cancelados; se pueden **revocar** en cualquier momento (incluso con el módulo apagado). La poda de mantenimiento borra enlaces vencidos o revocados hace más de 30 días.
4. **Qué ve el cliente final** (`getPublicTracking`): nombre de la empresa, referencia, origen, destino, estado en lenguaje del cliente, ETA y una línea de tiempo con solo `etiqueta + hora` de los eventos marcados `visibleToCustomer`. Nunca: conductor, placa, notas internas, tarifas, ni identificadores internos.
5. **Respuesta uniforme.** Token inexistente, vencido, revocado, tenant inactivo o módulo apagado dan la misma pantalla «Enlace no válido o vencido» (sin distinguir causas). `noindex`, `Referrer-Policy: no-referrer` y `Cache-Control: no-store` en `/seguimiento/*` (`next.config.ts`); la ruta se añade a `PRIVATE_PATH_PREFIXES`.
6. **Límite de uso.** `tracking.view` 60/min por IP (hash) en la página pública; `tenant.tracking_mail` 30 correos/hora por empresa al crear enlaces.
7. **Correos de hitos** (`notifyTrackingMilestone`): al llegar el viaje a `DRIVER_CONFIRMED`, `IN_TRANSIT` o `DELIVERED`, se avisa a los destinatarios de enlaces activos. Reserva única `TrackingNotification (linkId, toStatus)` antes de enviar (idempotente ante reintentos y doble camino web/offline); si el envío falla se libera la reserva. **Nunca lanza**: un fallo de correo no bloquea el cambio de estado.
8. **Módulo opcional `tracking`**, **apagado por defecto** también para los tenants existentes (nuevo `defaultEnabled` por módulo en `src/lib/modules.ts`; los cinco módulos anteriores conservan «encendido sin fila»). Se enciende en Configuración → Módulos.
9. **Multitenencia.** El tenant sale de la ruta/sesión y la membresía verificada para el panel; en la página pública sale del propio enlace (hash). Ningún `tenant_id` del navegador autoriza nada. Las tablas llevan `tenantId` y RLS activado en la migración.
10. **Auditoría** `tracking.link.create` y `tracking.link.revoke` (sin guardar el token).

## Alternativas descartadas
- *Token firmado sin tabla (JWT):* no se puede revocar ni contar vistas.
- *Guardar el token en claro para poder reenviarlo:* un respaldo filtrado daría acceso a todos los viajes.
- *Reutilizar el portal cliente:* exige alta de usuario; el objetivo es no requerirla.
- *Mapa en vivo:* fuera de alcance (ver ADR-044: solo lecturas puntuales, nunca visibles al cliente).

## Riesgos y límites conocidos
- Quien reciba el enlace puede reenviarlo; mitigación: vigencia corta, revocación, solo datos de bajo riesgo.
- El correo depende de SMTP/Resend configurado; sin él, el enlace se muestra en pantalla pero no se envía.
- El proveedor de correo real no se ha probado en la nube (solo Mailpit local).

## Verificación (local, 2026-12-04)
Unitarias (`tracking.test.ts`, plantillas, permisos, módulos), BD real (`tracking-position.db.test.ts`: aislamiento, unicidad de notificación, revocación, vencimiento) y E2E `TRK-001` (apagado por defecto → crear → correo → cliente abre sin cuenta → correo de hito → revocar). Detalle en `docs/VERIFICATION_LATEST.md`.

## Despliegue (requiere OK del dueño)
Migración aditiva `20261204131432_phase3_tracking_links_and_driver_position`: respaldo cifrado + restauración → `pnpm db:deploy` **antes** de fusionar → RLS/harden → comprobar 0 privilegios `anon`/`authenticated` → fusionar (despliega Production).

## Revisión independiente (2026-12-04)
Revisión de seguridad de solo lectura (agente independiente): sin hallazgos altos ni medios; confirmó aislamiento por `tenantId`, respuesta uniforme ante cualquier token inválido, token de 256 bits solo como hash, correos escapados y sin `Host` del cliente. **Residual aceptado (bajo):** los correos de hito no tienen un tope propio por hora (acotados por 5 enlaces × 3 hitos por viaje, y el módulo nace apagado); el límite de 5 enlaces activos no es atómico ante solicitudes simultáneas; un fallo de `appUrl()` tras crear el enlace deja un enlace huérfano que vence solo; la clave del límite de uso depende de `x-forwarded-for` (mismo patrón que el resto de la app).
