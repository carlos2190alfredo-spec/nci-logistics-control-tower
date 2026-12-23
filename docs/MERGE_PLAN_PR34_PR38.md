# Plan de fusión de #38 (huella o llave) y #34 (ubicación en vivo) sobre Neon

Fecha: 2026-12-23. **Nada de esto se ha ejecutado en la nube.** Cada paso contra Neon o Vercel necesita la aprobación
del dueño. Production despliega `main` sola: por eso se **migra antes de fusionar**.

Actualización: #38 ya está fusionado (`bd3c67e`) y migrado en Neon, según la sesión principal; falta #34.

| PR | Migración | Tablas nuevas | Si se fusiona sin migrar |
|---|---|---|---|
| #38 | `20261223060000_passkeys` | `webauthn_credentials`, `webauthn_challenges` | No se pueden usar llaves; el código TOTP sigue funcionando |
| #34 | `20261223045502_live_location` | `driver_live_location_consents`, `driver_location_devices`, `trip_live_positions` | **Falla la pantalla del conductor**, aunque el módulo esté apagado |

Las dos migraciones solo crean tablas, índices y restricciones nuevas; no cambian ni borran nada existente.

## Orden

1. **#38**: respaldo, migración, comprobación, fusión, revisión.
2. Traer `main` a #34 (chocará en `schema.prisma`, `account-claim.ts`, `cron-maintenance.ts` y documentos) y esperar
   GitHub en verde.
3. **#34**: los mismos pasos.

## Pasos de cada PR

Se hacen en el equipo que tiene instalado el respaldo (`~/nci-lct-respaldo`), con Docker abierto.

### 0. Preparar la rama

La migración solo existe en la rama del PR. En una copia limpia del repositorio:

```bash
git fetch origin && git switch <rama-del-PR> && git pull --ff-only
```

```bash
pnpm install --frozen-lockfile
```

Ramas: `feat/llaves-webauthn` (#38), `feat/ubicacion-en-vivo` (#34).

### 1. Respaldo

```bash
bash ~/nci-lct-respaldo/scripts/neon/respaldo.sh
```

Debe terminar sin error. Anotar el archivo nuevo de `~/nci-lct-respaldo/backups` y la hora (Neon Free solo permite
restaurar a un momento de las últimas 6 horas). Si falla, no seguir.

### 2. Cargar la conexión sin mostrarla

En una terminal nueva, que se cierra al terminar (queda con credenciales de Production):

```bash
set -a; . ~/nci-lct-respaldo/.env.backup; set +a
```

```bash
node -e 'const u=new URL(process.env.DATABASE_URL);console.log(u.username, u.hostname)'
```

Debe decir **`nci_app`** y un host **sin `-pooler`**. Ese archivo también tiene la conexión del propietario
(`BACKUP_DATABASE_URL`): **no** usarla para migrar.

### 3. Ver qué falta por aplicar

```bash
CONFIRM_DB_HOST=$(node -e 'console.log(new URL(process.env.DATABASE_URL).hostname)') pnpm db:deploy --status
```

Debe aparecer **una sola** migración pendiente, la del PR. (Con pendientes, el comando termina con código de error: es
lo normal.) Si aparece otra cosa, parar.

### 4. Aplicar

```bash
CONFIRM_DB_HOST=$(node -e 'console.log(new URL(process.env.DATABASE_URL).hostname)') pnpm db:deploy
```

Debe decir que la migración se aplicó y `Tablas sin RLS: 0`.

### 5. Comprobar en la base

```bash
docker run --rm -e DATABASE_URL postgres:17-alpine sh -c 'psql "$DATABASE_URL" -At -c "select tablename, tableowner, rowsecurity from pg_tables where tablename ~ '\''^(webauthn|driver_live|driver_location_devices|trip_live)'\'' order by 1"'
```

Cada tabla nueva debe salir con dueño `nci_app` y RLS `t`.

### 6. Fusionar

Quitar el borrador y fusionar el PR con CI y E2E en verde. Vercel despliega `main`.

### 7. Revisar la app publicada

Solo `/api/internal/liveness` para comprobar que responde (no `/health`: despierta Neon).

- **#38**: antes, confirmar en Vercel que la dirección pública (`NEXT_PUBLIC_APP_URL` o `APP_URL`) es la que usa la
  gente; las llaves quedan atadas a ese dominio. Entrar con una cuenta con MFA (el código debe seguir sirviendo),
  registrar la huella en «Seguridad de la cuenta», salir, entrar con la huella y quitarla.
- **#34**: abrir «Mis viajes» como conductor (es lo que fallaría sin las tablas). El módulo de ubicación debe verse
  apagado y bloqueado. **No** definir `LIVE_LOCATION_LEGAL_REVIEW` hasta que un abogado apruebe el texto.
- Al día siguiente, el cron de mantenimiento debe seguir en verde (ahora también limpia las tablas nuevas).

## Si la migración falla

| Mensaje | Causa | Qué hacer |
|---|---|---|
| `permission denied for table _prisma_migrations` o `row-level security policy ... _prisma_migrations` | Rol equivocado. No se creó nada | Volver al paso 2 |
| `permission denied for table users` (P3018) o `P3009` | Rol equivocado. No quedaron tablas, pero la migración quedó marcada como fallida y bloquea las siguientes | Con `nci_app` cargado: `pnpm exec prisma migrate resolve --rolled-back <migración>` y repetir el paso 4 |

No fusionar mientras el paso 5 no salga bien.

## Vuelta atrás

1. **Código** (lo normal): en Vercel, promover el despliegue anterior a la fusión y revertir el PR en Git, o el
   siguiente push lo vuelve a publicar. Tiene que ser un despliegue **posterior al paso a Neon (PR #42)**; uno anterior
   apunta a Supabase, que se borró el 2026-12-23 (PR #43). El código anterior ignora las tablas nuevas, así que se pueden dejar.
2. **Tablas** (no hace falta): solo después de revertir el código, y sabiendo que se pierden las llaves registradas o los
   consentimientos y posiciones. Con `nci_app`: `DROP TABLE` de las tablas de ese PR y
   `DELETE FROM _prisma_migrations WHERE migration_name = '<migración>'`.
3. **Datos dañados** (no se espera: las migraciones no tocan datos): restaurar Neon a la hora anterior a la migración
   (6 horas) o el respaldo del paso 1 en una base **vacía** con `scripts/neon/restaurar.sh`. Se pierde lo escrito después.

## Qué se ensayó (en local, no en Neon)

Con un rol sin superusuario ni `BYPASSRLS`, dueño de las tablas como `nci_app`:

- las migraciones de `main` y luego las dos, en el orden #38 → #34, se aplican; las cinco tablas quedan con ese dueño y
  RLS activo;
- con otro rol, la migración falla de las dos formas de la tabla anterior, y `migrate resolve --rolled-back` la
  recupera;
- borrar las tablas y su registro con el rol de la app funciona.

No se probó contra Neon ni `pnpm db:deploy` con la conexión real.
