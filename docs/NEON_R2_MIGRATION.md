# Migración a Neon (Postgres) y Cloudflare R2 (archivos)

Objetivo del dueño: que la app de demostración no cueste nada. No hay clientes reales (solo tenants demo).

## Estado al 2026-12-23

**Production y Preview usan Neon y R2** (ADR-075). Supabase ya no recibe tráfico de la app publicada; no se ha borrado ni pausado.

| Comprobación | Resultado |
|---|---|
| Restauración en Neon, conteos por tabla, índices y RLS | Iguales |
| Rol `nci_app` sin superusuario ni BYPASSRLS | Correcto |
| Archivos copiados a R2 (SHA-256) | 2 de 2 |
| Production: salud `scope=core`, inicio de sesión, descarga desde R2 | Correcto |
| Production: cron de mantenimiento (queda en `job_runs` de Neon), 401 sin clave | Correcto |
| Subida y descarga a R2 con el código de la app (`scripts/neon/probar-subida.ts`) | Correcto |
| Respaldo programado, copia en R2 y restauración de prueba | Correcto |

No probado: subir un archivo desde la interfaz publicada.

Vuelta atrás: promover en Vercel un despliegue anterior al cambio (conserva las variables de Supabase). Los datos escritos después en Neon no vuelven.

## Respaldo

`~/nci-lct-respaldo`, launchd `com.nci.respaldo-logistica`, cada día a las 13:00. Cifrado, verificado y copiado al bucket `nci-lct-respaldos`. Necesita Docker.
`BACKUP_ENCRYPTION_KEY` debe guardarse también fuera de este equipo: sin ella no se puede restaurar.

Restaurar: `pnpm backup:fetch <nombre>` y `bash scripts/neon/restaurar.sh <archivo.sql.enc>`. Usar ese guion: Neon añade al volcado líneas `pg_attver` que un Postgres normal rechaza, así que `backup:restore:postgres` falla con estos volcados.

## Notas

- El monitor externo debe usar solo `/api/internal/liveness`: `/health` mantendría Neon despierto y agotaría las 100 CU-horas.
- `infra/supabase/harden.sql` no aplica en Neon.
- Las migraciones usan la conexión directa (sin `-pooler`).
