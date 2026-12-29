# BACKLOG

## Requiere decisión del dueño

Revisado contra `git log` y el código el 2026-12-24. Lo tachado ya está hecho o decidido; el resto sigue abierto.

### Operación y permisos
- **Antivirus (D2), decidido el 2026-12-23:** sigue apagado («solo fotos»). Los PDF siguen en cuarentena. COD-09 cerrado (ADR-077, PR #45): sin una foto liberada no se aprueba la entrega.
- **Sembrar la demostración en la nube:** el dueño dijo «todavía no». El seed con foto y firma (PR #48 y #50) no llega allí hasta que se siembre, con su aprobación.
- ~~Reasignar en un viaje en ruta~~ (ADR-072, PR #36) · ~~ver el viaje sin señal, D9~~ (ADR-071, PR #37) · ~~ubicación en vivo~~ (ADR-073, PR #34: fusionada, pero apagada y bloqueada hasta la revisión legal).
- **Texto de consentimiento (D10, ADR-057):** pendiente de revisión.
- ~~**TENANT_ADMIN** no asigna ni aprueba evidencia; la matriz de permisos no era la única fuente (AUTZ-07).~~ Hecho en ADR-083 (PR #57, en Production).
- **Decidido el 2026-12-23:** el responsable de seguridad sí registra incidencias (no hace el seguimiento), ADR-070.
- ~~Bloquear un equipo al vencer su servicio~~: decidido el 2026-12-23, solo se avisa (así funciona hoy; bloquea una orden abierta).
- ~~Mensaje del conductor visible al cliente sin revisión~~: operaciones lo aprueba (ADR-077, PR #45).

### Cuentas y planes
- ~~Funciones de plan que no se aplican (AUTZ-06).~~ Hecho en ADR-084 (PR #58).
- ~~Revalidación reciente (ADR-019) sin usar en acciones sensibles (SEG-08).~~ Hecho en ADR-078 (PR #49). Por decisión del dueño (2026-12-24) no se pide al aprobar excepciones de cumplimiento ni en las acciones de plataforma sobre empresas. Las constancias viejas de `mfa_challenges` ya se purgan (mantenimiento diario).
- ~~Un código TOTP se puede reutilizar dentro de su ventana (SEG-07).~~ Hecho en ADR-076 (PR #46 fusionado y desplegado, migración aplicada en Neon el 2026-12-24; dato de la sesión principal).

### Datos y modelo
- ~~Estado de activos y enlace de los documentos de cumplimiento~~ (2026-12-26): estado restringido por `CHECK`; el documento exige una unidad existente (adenda de ADR-064). No se pasa a UUID.
- ~~Unir facturación y rentabilidad (FIN-13).~~ (ADR-081; PR #55, en Production).

### Decidido el 2026-12-26
- Cargos de contenedor (FIN-05): botón «Pasar al viaje» (adenda de ADR-064).
- Paradas de ruta (COD-21) y modo soporte (AUTZ-05): se dejan como están.
- Hora de entrega al reenviar la evidencia (COD-10): se conserva la del primer envío.
- Sigue abierto: confirmar con la terminal o la naviera cómo se cuentan los días de demora (FIN-04).

### Producto
- ~~Pantallas que faltaban para corregir y administrar~~ (ADR-085, 2026-12-27; PR #63, en Production).
- ~~Correos al cliente y al conductor, logotipo por empresa, coordenadas de paradas, cargo «anulado», reglas de documentos, roles nuevos, contactos de cliente, seguimiento de incidencias y capacidad de flota~~ (ADR-086; PR #65, en Production). Los correos quedan apagados hasta conectar un proveedor real.
- Decidido el 2026-12-28: ningún servicio externo por ahora.
- Escribir y publicar los textos de privacidad y términos (las páginas ya existen, vacías). Pide abogado.
- ~~Unificar el menú de administración con el operativo; barra inferior y búsqueda en el portal del cliente.~~ (ADR-080).
- Integraciones reales y WhatsApp.
- Cuentas por cobrar (marcar facturas como cobradas y ver las vencidas): sin decidir.
- ~~Plataforma completa~~ (2026-12-29, PR #67, en Production; `PLAN_PLATAFORMA_COMPLETA.md`). Lo que quedó por decidir o pulir está en `HANDOFF_LATEST.md`.
- ~~WebAuthn/FIDO2 como segundo factor adicional (MFA-VULN-008)~~ (ADR-074).
- Revisión legal de la IA externa (D7) y de los consentimientos.

### Del dueño, fuera del código
- Probar un acceso con MFA en Production; configurar las alertas (`OPERATIONS_BACKUP_AND_ALERTS.md`), sink de logs y dominio propio. El respaldo diario está activo desde el 2026-12-28.
- Cargar las reglas de documentos de cada empresa en Cumplimiento y registrar odómetros.
- Demostración: nombre de la empresa, correo del propietario y plan de Supabase.
- Borrar en staging el viaje TR-0011 y la tarifa de 100.00 USD del recorrido del 2026-12-05.

## Pendiente técnico

- `@smithy/core` 3.29.2 sigue marcada como obsoleta (fallo al ocultar datos con un logger propio). Ningún cliente S3 del proyecto usa logger propio: sin exposición. Subirlo con el próximo salto del SDK de AWS, probando contra el almacenamiento real.
- ~~`ATTACHMENT-E2E-004` con `read ECONNRESET`~~: causa reproducida y corregida el 2026-12-24 (socket reutilizado justo cuando el servidor lo cierra; las pruebas de ese endpoint reintentan una vez). Otras pruebas que usan `request` después de una pausa de varios segundos tienen la misma exposición; si falla alguna, es el mismo arreglo (`maxRetries: 1`).
- ~~Auditorías escritas después de la transacción~~ (ADR-079, 2026-12-24).
- ~~`.env.example` copiado tal cual rompe el seed y los envíos del conductor~~ (ADR-080, 2026-12-25).
- ~~Las suites E2E exigen `DATABASE_URL` exportada~~ (2026-12-25): sin ella, `global-setup.ts` carga `.env.local`.
- ~~Aviso «getServerSnapshot should be cached» en la pantalla del conductor~~ (2026-12-25).
- ~~Cumplimiento: contadores leyendo todos los documentos~~ (2026-12-25, adenda de ADR-069): se cuentan en la base, sin migración. El PDF y el semáforo por viaje siguen leyendo los documentos completos.
- ~~Mejora del render visual de la firma en el POD PDF~~: revisado el 2026-12-24 sobre un PDF generado; la firma sale completa en su recuadro y el dibujo no se cambió. Se quitó el punto doble del pie («a. m..»).
- `actions.ts` demasiado grande (solo refactor; no se recomienda ahora).

## Resuelto (entradas anteriores, comprobadas el 2026-12-23)

- ~~Remoto Git y CI, PostgreSQL y almacenamiento gestionados, SMTP, secretos y despliegue~~ (ADR-036, staging/Production; quedan los puntos del dueño de arriba).
- ~~ADR-054: primera liberación real~~ queda como comprobación del dueño junto con D2.
- ~~Tildes y fechas día/mes~~ (ADR-055) · ~~botones con carga pegada~~ (ADR-060, Next 16.5.1) · ~~estado y descarga de evidencia~~ (ADR-059) · ~~precarga de `/trips`~~ (PR #14).
- ~~Ofrecer la evidencia en el historial~~ (ADR-065).
- ~~Escapar `%`/`_` en las búsquedas~~ y ~~dejar de guardar puntos de demostración en viajes reales~~ (ADR-070).
- ~~`STREAM-DUP-001` supera los 30 s con la máquina cargada~~ (ADR-070: plazo de 120 s).

## Programa Panamá — pendientes (post-piloto)

- Cargar reglas regulatorias reales (`ComplianceRule`) con fuente y vigencia. La pantalla y el semáforo que las usan
  se programaron en ADR-086 (antes la tabla no la leía nada); los datos siguen sin cargar.
- ~~Mantenimiento preventivo de flota~~: aviso por fecha (ADR-045), código de activo validado contra la flota (ADR-048)
  y aviso por km (ADR-053; falta que se registren odómetros). Al vencer solo se avisa (decisión del 2026-12-23).
- Conectar una integración real reemplazando su provider `Disabled*`.
- ~~Rentabilidad por equipo/conductor~~ (2026-12-04 — ADR-046) y ~~filtro por fechas~~ (2026-12-04 — ADR-047).

## Deuda técnica

- Reducir 2 advisories transitivas restantes (`effect` via Prisma CLI, `postcss` via Next+geist) — actualmente `NOT_REACHABLE` en runtime, documentado en `DEPENDENCY_REACHABILITY.md`.
- Reducir advertencia Turbopack/Prisma si se vuelve bloqueante.

## Completado

- ~~Cambio y recuperacion de password por Mailpit~~ (ya implementado)
- ~~Verificacion de correo al crear tenant y usuarios~~ (2026-07-15 — ver ADR-033)
- ~~Plantillas de email profesionales~~ (2026-07-15 — HTML con branding NCI)
- ~~SMTP con autenticacion para produccion~~ (2026-07-15 — `mail.ts` soporta `MAIL_USER`/`MAIL_PASSWORD`/`MAIL_SECURE`)
- ~~`.env.example` con documentacion completa~~ (2026-07-15)
- ~~Workflows de CI (lint/typecheck/test/build/security + E2E)~~ (2026-07-15)
- ~~Guia de despliegue en produccion~~ (2026-07-15 — `docs/DEPLOYMENT.md`)
- ~~Limpieza de lint warnings~~ (2026-07-15 — 0 warnings)
- ~~Excepciones aprobadas de cumplimiento y mantenimiento~~ (2026-07-21 — bloquea assign, skippable con excepción activa, auditada)
- ~~Reporte PDF de cumplimiento con branding del tenant~~ (2026-07-21)
- ~~Reporte PDF de finanzas con branding del tenant~~ (2026-07-21 — OWNER/ADMIN only, rate-limited)
- ~~Modo soporte auditado con banner visible y cierre auditado~~ (2026-07-22 — sección 22 del spec)
- ~~E2E de módulos Panamá (cumplimiento, contenedores, hazmat, mantenimiento, finanzas, tenant isolation)~~ (2026-07-22 — 10/10 verde)
- ~~Estabilización E2E contra rate-limit MFA~~ (2026-07-23 — globalSetup + retries + beforeEach por spec)
