# CHATGPT MEMORY UPDATE — NCI Logistics Control Tower

Copia este bloque a tu ChatGPT para mantener contexto del proyecto.

---

## Actualización 2026-12-06 — Rutas y ubicación (ADR-057, borrador)

- Hoy la ETA que se muestra es «hora de recogida + 4 h» y el mapa es de demostración.
- Waze no ofrece API de ruta/ETA (Transport SDK terminado el 2026-11-01); Google no tiene rutas de camión en Panamá; una PWA no puede rastrear en segundo plano.
- Recomendación: enlaces Maps/Waze (hecho, apagado) → coordenadas y ETA honesta → openrouteservice camión → servidor de ubicación en vivo con piloto Traccar Client → app Android propia.
- Nada activado, sin cuentas ni costos. La ubicación en vivo requiere decisiones del dueño y abogado.

---

## Estado actual del proyecto (2026-07-13)

NCI Logistics Control Tower es una plataforma SaaS multitenant de logistica
construida con Next.js 16 App Router, TypeScript strict, Prisma ORM, PostgreSQL.

### Completado hasta la fecha:

1. **Diseño visual profesional** — Design system con tokens CSS, animaciones, responsive
2. **Offline + PWA** — Service worker, IndexedDB, foto sync, acciones offline
3. **Seguridad** — MFA TOTP, session rotation, ClamAV, AES-256-GCM, argon2
4. **File pipeline** — Cuarentena → scan → promote, EXIF removal
5. **Observabilidad** — Health checks, metricas, alertas, system status
6. **Product completion** — CRUD tenants, usuarios, conductores, integraciones,
   IA basada en reglas, feedback bidireccional, onboarding, demo mode

### Stack tecnico:
- Next.js 16 + Turbopack
- TypeScript strict
- Prisma ORM + PostgreSQL (port 5433)
- argon2 para contraseñas
- AES-256-GCM para credenciales de integracion
- ClamAV para escaneo de archivos
- Playwright para E2E (80 tests, workers=1)

### Patrones clave:
- Server actions con requirePlatformRole/requireTenantRole + audit()
- StatusTone: "neutral" | "info" | "progress" | "success" | "warning" | "danger" (NO "default", NO "primary")
- MetricTone: "default" | "primary" | "success" | "warning" | "danger" (NO "neutral")
- PageHeader usa prop `actions` (no children)
- Field defaults required=true — usar required={false} explícitamente
- Enums nuevos importar de @/generated/prisma (NO de @/generated/prisma/enums)
- Prisma JSON fields castear a Record<string, string | number>
- searchParams en Next.js pages es Promise<Record<string, string | string[] | undefined>>

### Reglas de seguridad (31 restricciones):
- No push, no remote, no APIs externas reales
- Autorizacion siempre en servidor
- TenantId nunca confiado desde navegador
- Interfaz en español
- Working tree limpio despues de cada commit

### Rutas: 55 total
- 10 plataforma (/platform/*)
- 14 admin tenant (/t/[slug]/admin/*)
- 4 operacion (/t/[slug]/, settings, portal, driver)
- 4 autenticacion (login, mfa, recuperar)

### Documentacion:
- 5 guias de usuario por rol
- 57+ documentos en /docs
- Task reports en /docs/task-reports
- ADRs en /docs/decisions

### Proximos pasos:
- Pruebas formales con usuarios reales
- Activar integraciones reales
- Load testing
- CI/CD pipeline
- Produccion

---

## CHATGPT MEMORY UPDATE — 2026-12-04 (rama `feat/fase3-seguimiento-posicion`, sin fusionar)

Hechos verificados:
- Construido: enlace público de seguimiento para el cliente final con correos de hitos (ADR-043) y posición puntual del conductor al cambiar de estado con consentimiento explícito (ADR-044). Módulos `tracking` y `driver_position` apagados por defecto (nuevo `defaultEnabled` por módulo).
- Seguridad: token de 256 bits guardado solo como hash, respuesta uniforme ante token inválido, 30 días, revocable; posición con 5 decimales, 90 días, se borra al retirar el consentimiento, solo cola offline, visible a propietario/administrador/gerente de operaciones; consentimiento comprobado dentro de la transacción con bloqueo de fila.
- Verificado en local: tsc, eslint, 1971 pruebas unitarias, 91 de BD, security:check, build, E2E nuevo 2/2 y regresión de offline/PWA/conductor 25/25; E2E completa 117 + 4 intermitentes + 1 fallo (SEC-AUTH-002) que pasa 4/4 en aislado. Revisión de seguridad independiente: sin hallazgos altos/medios; dos bajos corregidos con prueba.
- Migración `20261204131432_phase3_tracking_links_and_driver_position` aplicada en local y en **staging** (2026-12-04, con OK del dueño): respaldo cifrado verificado y restaurado, `db:deploy`, RLS 76/76, 0 privilegios anon/authenticated. PR #3 fusionado a `main` el 2026-12-04 (`9b96382`, con OK del dueño); Production READY, liveness 200, sin errores de runtime; módulos apagados por defecto.
- Decisiones del dueño: supuestos de ADR-042 confirmados (USD, ITBMS referencial, propietario/administrador editan tarifas).
- Pendiente: revisión legal del texto de consentimiento antes de activar `driver_position` en una empresa real; ClamAV sin alojamiento (subidas en cuarentena, health 503 a propósito); prueba en teléfono real y con proveedor de correo real.
- Trampa de entorno: el puerto 3000 lo ocupa a veces un render de Remotion de otro proyecto del usuario; no matarlo, esperar y arrancar el servidor propio antes de Playwright.

---

## CHATGPT MEMORY UPDATE — 2026-12-04 (2) (rama `feat/fase4-servicios-por-vencer`, sin fusionar)

Hechos verificados:
- Construido ADR-045 «Servicios por vencer»: regla pura por fecha (vencido / por vencer a 30 días) sobre la última orden de mantenimiento completada con «próximo servicio»; tarjeta en `/maintenance` y aviso en la bandeja del Resumen (módulo `maintenance` encendido + `tenant.maintenance.view`). Sin migración, sin IA, sin correos. El km se muestra solo como dato (no hay odómetro en vivo).
- Revisión independiente: defecto alto corregido (el aviso reaparecía al completar la orden que lo cubría) + 4 menores (código de activo sin distinguir mayúsculas, cobertura durante la orden ancla, consulta consistente, bandeja acotada a 3 + resumen). Cada uno con prueba de regresión.
- Verificado en local: tsc, eslint, `security:check`, `pnpm build`, 1986 unitarias, 95 de BD, E2E MNT-DUE-001 (1/1, con ciclo completo) y regresión 19 pasan + 1 intermitente conocida. Arreglado de paso el desborde móvil de `/maintenance`.
- PR #3 (seguimiento + posición) ya fusionado y en Production; módulos apagados por defecto; texto de consentimiento pendiente de revisión legal.
- ADR-045 fusionado a `main` el 2026-12-04 con OK del dueño (PR #4, `4f6bc56`); GitHub 5/5 checks y Production READY, `/login` 200. Pendiente del dueño, opcional: decidir si se quiere aviso por kilometraje (exige registrar odómetro periódicamente + migración).


---

## CHATGPT MEMORY UPDATE — 2026-12-04 (3) (fusionada a `main`, PR #5, `214f6cc`)

Hechos verificados:
- PR #4 (ADR-045 «Servicios por vencer») ya fusionado a `main` y en Production con OK del dueño.
- Construido ADR-046 «Rentabilidad por activo»: el conductor se agrupa por id (antes por nombre, fusionaba homónimos), nueva tabla «Por remolque o chasis» y el margen de vehículo y remolque descuenta el mantenimiento completado (margen neto). Los totales y las demás tablas NO lo descuentan, a propósito. Sin migración, sin IA.
- Un código de orden de mantenimiento que no existe en la flota aparece marcado «Código sin activo en la flota»; el mantenimiento se suma en BD (`groupBy`) sin tope de filas.
- Verificado en local: tsc, eslint, `security:check`, `pnpm build`, 1996 unitarias, 100 de BD, E2E FIN-ASSET-001 (con 375 px y acceso del despachador al PDF) y regresión 17 pasan + 4 intermitentes conocidas.
- ADR-046 fusionado a `main` con OK del dueño (GitHub 5/5 checks, Production READY, `/login` 200). Pendiente del dueño, opcional: aviso por kilometraje, validar el código de mantenimiento contra la flota, filtro por fechas.
- Previo no tocado: las líneas financieras se leen con `take: 10000` sin orden.

---

## CHATGPT MEMORY UPDATE — 2026-12-04 (4) (fusionada a `main`, PR #6, `b5f1efe`)

Hechos verificados:
- PR #5 (ADR-046) fusionado a `main` y en Production con OK del dueño.
- Construido ADR-047 «Rentabilidad por periodo»: parámetros de URL `periodo` (`todo`, `mes`, `mes_anterior`, `30d`, `90d`, `anio`, `personalizado` con `desde`/`hasta`); días de Panamá (UTC-5), intervalo `[desde, hasta_exclusivo)`; viajes por fecha programada y mantenimiento por fecha de finalización. Pantalla, PDF y CSV usan la misma regla pura (`src/lib/finance/period.ts`). Sin migración, sin IA.
- Pantalla: un periodo inválido avisa y muestra todo el historial. Descargas: un periodo inválido responde 400 (la revisión independiente halló que entregaba todo el historial sin avisar).
- Verificado en local: tsc, eslint, `security:check`, `pnpm build`, 2010 unitarias, 104 de BD, E2E FIN-PERIOD-001 y regresión 19 + 3 intermitentes conocidas.
- Fusionada con OK del dueño (CI 4/4 verde, Production READY, `/login` y liveness 200). Previo no tocado: líneas financieras con `take: 10000`.
