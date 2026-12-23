# Migración a Neon (Postgres) y Cloudflare R2 (archivos)

Objetivo del dueño: que la app de demostración no cueste nada. No hay clientes reales (solo tenants demo).

## Estado al 2026-12-23

**Production sigue en Supabase.** Solo la vista previa de la rama `chore/neon-r2` usa Neon y R2.

| Comprobación | Resultado |
|---|---|
| Restauración en Neon, conteos por tabla, índices y RLS | Iguales |
| Rol `nci_app` sin superusuario ni BYPASSRLS | Correcto |
| Archivos copiados a R2 (SHA-256) | 2 de 2 |
| Preview: salud `scope=core`, inicio de sesión, descarga | Correcto |
| Subida y descarga a R2 con el código de la app (`scripts/neon/probar-subida.ts`) | Correcto |
| Cron de mantenimiento (app local contra Neon) | 200 con clave, 401 sin ella |
| Respaldo programado, copia en R2 y restauración de prueba | Correcto |

No probado: subida desde la interfaz de la vista previa (su dirección no está en `ALLOWED_ORIGINS`, ocurre igual sin migrar) ni el cron en Vercel (solo corre en Production).

## Pasar Production (requiere OK del dueño)

1. Cambiar el token R2 `nci-lct-app` (Roll) y actualizar `.env.neon`, Vercel y `.env.backup`.
2. `bash scripts/neon/migrar-base.sh` para refrescar Neon y `scripts/neon/copiar-archivos.cjs` para los archivos.
3. En Vercel, Production: `DATABASE_URL`, `MINIO_*` y `STORAGE_REGION=auto` (`scripts/neon/variables-vercel.sh`).
4. Redesplegar y probar salud, inicio de sesión, subida, descarga y cron.
5. Actualizar las notas del repo y unir la rama.

Vuelta atrás: restaurar en Vercel los valores de Supabase. El proyecto de Supabase no se borra ni se pausa sin OK.

## Respaldo

`~/nci-lct-respaldo`, launchd `com.nci.respaldo-logistica`, cada día a las 13:00. Cifrado, verificado y copiado al bucket `nci-lct-respaldos`. Necesita Docker.
`BACKUP_ENCRYPTION_KEY` debe guardarse también fuera de este equipo: sin ella no se puede restaurar.

Restaurar: `pnpm backup:fetch <nombre>` y `bash scripts/neon/restaurar.sh <archivo.sql.enc>`. Usar ese guion: Neon añade al volcado líneas `pg_attver` que un Postgres normal rechaza, así que `backup:restore:postgres` falla con estos volcados.

## Notas

- El monitor externo debe usar solo `/api/internal/liveness`: `/health` mantendría Neon despierto y agotaría las 100 CU-horas.
- `infra/supabase/harden.sql` no aplica en Neon.
- Las migraciones usan la conexión directa (sin `-pooler`).
