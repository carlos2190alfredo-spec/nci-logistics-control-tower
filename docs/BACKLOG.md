# BACKLOG

## Producción — bloqueantes externos (fuera del alcance del código)

- Configurar remote Git (GitHub/GitLab) y conectar CI (workflows ya listos en `.github/workflows/`).
- Provisionar PostgreSQL managed (RDS/Cloud SQL/Supabase).
- Provisionar bucket S3 con acceso privado y CORS.
- Configurar proveedor SMTP transaccional (SES/SendGrid/Postmark/Resend) con dominio verificado.
- Provisionar dominio + certificado TLS.
- Configurar vault de secretos (SSM/Doppler/Vault).
- Programar backups automatizados y DR drill trimestral.
- Programar `pnpm demo:reset` con cron si se mantienen tenants demo en un entorno compartido.
- Configurar sink de logs (CloudWatch/Datadog/Grafana Cloud).

**Nota:** el rate-limit ya es multi-instancia (persistido en PostgreSQL,
`RateLimitProvider` conmutable). Redis solo seria una optimizacion de
rendimiento, no un requisito de correccion.

Ver [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Decisiones del dueño pendientes (2026-12-05)

- **ADR-054 (fusionado, PR #13, interruptor encendido el 2026-12-05):** confirmar la primera liberación real en Production (foto «disponible» o cron con re-escaneados).
- **PDF sin antivirus:** siguen en cuarentena mientras ClamAV esté apagado. Opción B gratuita: ClamAV en Oracle Cloud Always Free (mantenimiento propio); opción de pago: reactivar Fly.io.

## Hallazgos del recorrido con sesión (2026-12-05, detalle en VERIFICATION_LATEST)

> Tildes, fechas, estado de archivos y precarga: corregidos en `fase4/ui-hallazgos` (ADR-055), pendiente de fusionar. Quedan: descarga de evidencia desde el centro de control y la carga pegada de los botones.

- Tildes y eñes que faltan en la interfaz (login, Resumen, Viajes, Configuración, conductor).
- Fechas: lista de viajes en formato mes/día; unificar a día/mes (es-PA) con el helper de `datetime.ts`.
- Botones «Asignar»/«Avanzar» con carga pegada de forma intermitente: reproducir con un clic humano; los datos sí se guardan.
- Mostrar al propietario el estado de cada archivo de evidencia y permitir bajarlo (hoy solo el portal del cliente).
- Precarga excesiva de variantes de `/trips`.
- Datos de prueba de este recorrido: viaje TR-0011 y una tarifa de 100.00 USD en Panatruck Demo (staging).

## Evidencia (ADR-059, 2026-12-07)

- Portal del cliente: el enlace del POD en «Documentos autorizados» responde 403 (reproducido en local); «Descargar POD» sí funciona.
- Ofrecer la evidencia en el historial de viajes cerrados.

## Mejoras post-lanzamiento

- Actualizar `@smithy/core` (3.29.1/3.29.2 marcadas como obsoletas por un fallo de ocultamiento en loggers personalizados; la app no usa logger personalizado en el cliente S3, revisar igualmente).
- `service-workflow.spec.ts`: 1 falla intermitente de 9 corridas sin registrar la causa (tras endurecer la línea 175).

- **WebAuthn/FIDO2** como segundo factor adicional (MFA-VULN-008).
- Mejora del render visual de firma en el POD PDF.
- Conectar WhatsApp real (hoy es integracion `disabled` conmutable en el registry).

## Programa Panamá — pendientes (post-piloto)

- Cargar reglas regulatorias reales (`ComplianceRule`) con fuente y vigencia
  (**tarea de datos, no de código** — modelo, semáforo y aviso de validación
  humana ya cargados desde el spec).
- Mantenimiento preventivo de flota: aviso por fecha hecho (ADR-045); código de activo validado contra la flota (ADR-048, 2026-12-04). Pendiente
  el aviso por km (hecho, ADR-053, 2026-12-05; falta que se registren odómetros) y el bloqueo de equipo
  por vencimiento (hoy solo bloquea una orden abierta).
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

> Rediseño responsive (ADR-056, rama `fase4/ui-premium`): quedan unificar el menú de administración con el operativo (decisión del dueño), reducir el HTML de `/trips` (1,55 MB con 34 viajes), escapar `%`/`_` en las listas con `?q=`, auditar con sesión la plataforma y llevar barra inferior/búsqueda al portal del cliente.

> ETA y mapa (ADR-058): dejar de guardar los puntos de demostración en `routePoints` de viajes reales (fase de rutas); la ETA escrita no se actualiza sola.
