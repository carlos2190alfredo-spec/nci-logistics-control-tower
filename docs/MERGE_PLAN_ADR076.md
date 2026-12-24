# Plan de fusión de ADR-076 (código TOTP de un solo uso) sobre Neon

**Ya aplicado (2026-12-24, dato de la sesión principal):** migración en Neon, PR #46 fusionado y desplegado. El plan
queda como registro y como guía de vuelta atrás.

Fecha del plan: 2026-12-23. Cada paso contra Neon o Vercel necesita la aprobación del dueño. Production despliega
`main` sola: por eso se **migra antes de fusionar**.

> **El orden no es opcional.** Con el código nuevo y sin la columna, **nadie puede entrar**: el acceso de cualquier
> cuenta, tenga o no MFA, falla (`P2022`, ensayado en local).

| Migración | Cambio | Con el código anterior |
|---|---|---|
| `20261223180000_totp_single_use` | Columna opcional `user_mfa_secrets.last_totp_step` | La ignora |

No cambia ni borra datos, ni permisos, ni RLS. Es instantánea.

## Pasos

Se hacen en el equipo que tiene instalado el respaldo (`~/nci-lct-respaldo`), con Docker abierto.

### 0. Preparar la rama

```bash
git fetch origin && git switch feat/totp-un-solo-uso && git pull --ff-only
```

```bash
pnpm install --frozen-lockfile
```

### 1. Respaldo

```bash
bash ~/nci-lct-respaldo/scripts/neon/respaldo.sh
```

Debe terminar sin error. Anotar el archivo nuevo de `~/nci-lct-respaldo/backups` y la hora. Si falla, no seguir.

### 2. Cargar la conexión sin mostrarla

En una terminal nueva, que se cierra al terminar (queda con credenciales de Production):

```bash
set -a; . ~/nci-lct-respaldo/.env.backup; set +a
```

```bash
node -e 'const u=new URL(process.env.DATABASE_URL);console.log(u.username, u.hostname)'
```

Debe decir **`nci_app`** y un host **sin `-pooler`**. **No** usar `BACKUP_DATABASE_URL` para migrar.

### 3. Ver qué falta por aplicar

```bash
CONFIRM_DB_HOST=$(node -e 'console.log(new URL(process.env.DATABASE_URL).hostname)') pnpm db:deploy --status
```

Debe aparecer **una sola** migración pendiente: `20261223180000_totp_single_use`. (Con pendientes, el comando termina
con código de error: es lo normal.) Si #34 (ubicación en vivo) aún no está migrado, aplicar primero su plan
(`docs/MERGE_PLAN_PR34_PR38.md`). Si aparece otra cosa, parar.

### 4. Aplicar

```bash
CONFIRM_DB_HOST=$(node -e 'console.log(new URL(process.env.DATABASE_URL).hostname)') pnpm db:deploy
```

Debe decir que la migración se aplicó y `Tablas sin RLS: 0`.

### 5. Comprobar en la base

```bash
docker run --rm -e DATABASE_URL postgres:17-alpine sh -c 'psql "$DATABASE_URL" -At -c "select column_name, data_type, is_nullable from information_schema.columns where table_name = '\''user_mfa_secrets'\'' and column_name = '\''last_totp_step'\''"'
```

Debe salir `last_totp_step|integer|YES`.

### 6. Fusionar

Con CI y E2E en verde. Vercel despliega `main`.

### 7. Revisar la app publicada

- `/api/internal/liveness` responde.
- Entrar con una cuenta con MFA: funciona con el código.
- Salir y volver a entrar **con el mismo código** enseguida: debe decir «incorrecto o ya usado». Con el siguiente, entra.

## Si la migración falla

| Mensaje | Causa | Qué hacer |
|---|---|---|
| `permission denied for table _prisma_migrations` | Rol equivocado. No cambió nada | Volver al paso 2 |
| `must be owner of table user_mfa_secrets` (P3018) o `P3009` | Rol equivocado. No se creó la columna, pero la migración quedó marcada como fallida y bloquea las siguientes | Con `nci_app` cargado: `pnpm exec prisma migrate resolve --rolled-back 20261223180000_totp_single_use` y repetir el paso 4 |

No fusionar mientras el paso 5 no salga bien.

## Vuelta atrás

1. **Código** (lo normal): en Vercel, promover el despliegue anterior y revertir el PR en Git, o el siguiente push lo
   vuelve a publicar. El código anterior ignora la columna, así que se puede dejar. Los códigos vuelven a ser
   reutilizables.
2. **Columna** (no hace falta): solo **después** de revertir el código (si no, vuelve a fallar el acceso de todos).
   Con `nci_app`: `ALTER TABLE "user_mfa_secrets" DROP COLUMN "last_totp_step";` y
   `DELETE FROM _prisma_migrations WHERE migration_name = '20261223180000_totp_single_use';`.

## Qué se ensayó (en local, no en Neon)

Con un rol sin superusuario ni `BYPASSRLS`, dueño de las tablas como `nci_app`: todas las migraciones se aplican, la
vuelta atrás funciona, `--status` muestra la pendiente y `pnpm db:deploy` la vuelve a aplicar con `Tablas sin RLS: 0`;
los dos fallos de la tabla anterior se reproducen y `migrate resolve --rolled-back` recupera el segundo. Sin la
columna, el código nuevo falla al consultar cualquier cuenta. No se probó contra Neon.
