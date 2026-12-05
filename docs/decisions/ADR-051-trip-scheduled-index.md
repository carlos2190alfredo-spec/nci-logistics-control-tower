# ADR-051 — Índice de viajes por (empresa, fecha programada)

Fecha: 2026-12-05 · Estado: **propuesto (rama `fase4/trip-scheduled-index`; migración aditiva sin aplicar en staging)** · Contexto: pendiente declarado en ADR-047 («`Trip` no tiene índice `(tenantId, scheduledAt)`; conviene añadirlo si crece») y ADR-050.

## Problema
La rentabilidad por periodo (ADR-047/050) filtra las líneas financieras por `trip.scheduledAt` dentro de un tenant. Hoy `Trip` solo tiene índices por `(tenantId, customerAccountId, status)` y `(tenantId, driverId)` y la unicidad `(tenantId, reference)`; la búsqueda por fecha recorre los viajes del tenant. Con pocos viajes no se nota; con decenas de miles, cada consulta de periodo, PDF o CSV lo paga.

## Decisión
1. Añadir `@@index([tenantId, scheduledAt])` a `Trip`. Migración **aditiva**: una sola sentencia `CREATE INDEX "trips_tenant_id_scheduled_at_idx" ON "trips"("tenant_id", "scheduled_at")`. Sin cambios de columnas, datos, RLS ni privilegios.
2. **Compatible hacia atrás en ambos sentidos:** el código no depende del índice (solo lo aprovecha el planificador), de modo que el orden código/migración no puede romper nada; aun así se sigue el runbook (`docs/STAGING_DEPLOYMENT.md`, «Orden de migraciones»).
3. **Una prueba de BD** comprueba que el índice existe, para detectar una base a la que no se aplicó la migración.

## Alternativas descartadas
- *`CREATE INDEX CONCURRENTLY`:* Prisma ejecuta cada migración en una transacción y `CONCURRENTLY` no puede ir dentro de una. La tabla `trips` es pequeña a la escala actual; el bloqueo de escritura durante el `CREATE INDEX` dura milisegundos. Si la tabla creciera mucho antes de aplicar, convendría crearlo a mano con `CONCURRENTLY` y marcar la migración como aplicada.
- *Índice parcial o incluyendo `status`:* no hay evidencia de consultas que lo justifiquen; se mide antes de añadir más.

## Pendiente / riesgos
- **No se midió el efecto** con datos grandes: con la base local (pocos viajes) el planificador puede preferir un recorrido secuencial. El beneficio es esperado, no medido.
- Un índice más encarece ligeramente cada alta/edición de viaje.
- **Aplicar en staging/Production exige aprobación del dueño** (base compartida): respaldo cifrado verificado → `pnpm db:deploy` → `harden.sql` → comprobar RLS y 0 privilegios `anon`/`authenticated` → `db:deploy --status` sin pendientes.

## Verificación (local, 2026-12-05)
`prisma migrate dev --create-only` genera solo el `CREATE INDEX`; `migrate deploy` lo aplica en la base local y `migrate status` queda al día. `pnpm test:db`: 128 pasan en 17 archivos (nuevo `trip-index.db.test.ts`). Detalle en `docs/VERIFICATION_LATEST.md`.
