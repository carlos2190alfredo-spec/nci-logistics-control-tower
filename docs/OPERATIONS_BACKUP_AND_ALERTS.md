# Respaldo diario externo y alertas: pasos del propietario

Fecha: 2026-12-13 (ADR-067). Decisiones del propietario: copia cifrada diaria en un almacén externo gratuito (pérdida
máxima 24 h, recuperación en 8 h) y aviso por correo más un monitor externo gratuito. **Nada de esto está creado ni
programado.** Las cuentas, claves y tareas las crea el propietario; no pegue claves en el chat ni en el repositorio.

## A. Respaldo diario en Cloudflare R2

1. Cree una cuenta de Cloudflare y active R2. Puede pedir una tarjeta. Según la
   [página de precios](https://developers.cloudflare.com/r2/pricing/) (consultada el 2026-12-13), sin costo: 10 GB-mes,
   1 millón de operaciones de escritura y 10 millones de lectura al mes, sin cobro por descarga. Pasado eso se cobra.
2. Cree un bucket **privado** (p. ej. `nci-lct-respaldos`) con una regla de ciclo de vida que borre objetos a los 30
   días. El programa nunca borra nada del bucket.
3. Cree un token de R2 con permiso «Object Read & Write» **solo para ese bucket**.
4. Genere la clave de cifrado y guárdela en un gestor de contraseñas. **Sin ella la copia no se puede abrir.**

   ```bash
   openssl rand -hex 32
   ```

5. En el equipo que hará el respaldo, en la carpeta del proyecto, cree `.env.backup` (git lo ignora):

   ```
   DATABASE_URL=            # nube, conexión de sesión (:5432): aquí queda el registro que muestra «Estado del sistema»
   BACKUP_DATABASE_URL=     # la misma base
   MINIO_ENDPOINT=          # endpoint S3 de Supabase Storage
   MINIO_ACCESS_KEY=
   MINIO_SECRET_KEY=
   MINIO_BUCKET=
   STORAGE_REGION=
   BACKUP_ENCRYPTION_KEY=
   BACKUP_OFFSITE_ENDPOINT=https://<id-de-cuenta>.r2.cloudflarestorage.com
   BACKUP_OFFSITE_BUCKET=nci-lct-respaldos
   BACKUP_OFFSITE_ACCESS_KEY_ID=
   BACKUP_OFFSITE_SECRET_ACCESS_KEY=
   BACKUP_OUTPUT_DIR=       # carpeta local
   BACKUP_KEEP=7
   OPS_ALERT_EMAIL=         # para que un fallo del respaldo avise; junto con las MAIL_* de la nube
   MAIL_HOST=
   MAIL_PORT=
   MAIL_SECURE=
   MAIL_USER=
   MAIL_PASSWORD=
   MAIL_FROM=
   ```

   ```bash
   chmod 600 .env.backup
   ```

6. Primera copia, a mano. Necesita `pg_dump` 17 o Docker abierto:

   ```bash
   set -a && . ./.env.backup && set +a && pnpm backup:scheduled
   ```

   Debe terminar en «Respaldo verificado», aparecer en el bucket y en «Estado del sistema».
7. **Ensayo de restauración** (obligatorio una vez, y después cada mes). Baje la copia y restáurela en servicios
   locales descartables; no use `.env.backup` para restaurar:

   ```bash
   set -a && . ./.env.backup && set +a && pnpm backup:fetch <nombre-de-la-copia> backups/ensayo
   ```

   ```bash
   RESTORE_DATABASE_URL=postgresql://postgres:<clave>@127.0.0.1:55432/postgres BACKUP_ENCRYPTION_KEY=<clave-de-cifrado> pnpm backup:restore:postgres backups/ensayo
   ```

   ```bash
   BACKUP_ENCRYPTION_KEY=<clave-de-cifrado> pnpm backup:restore:minio backups/ensayo
   ```

   El Postgres descartable se crea como indica `docs/BACKUP_ARCHITECTURE.md`; los archivos van al MinIO local.
8. Prográmelo a diario (en Mac, con `launchd`). Guarde esto como
   `~/Library/LaunchAgents/com.nci.respaldo.plist`, con la ruta real del proyecto:

   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
   <plist version="1.0"><dict>
     <key>Label</key><string>com.nci.respaldo</string>
     <key>ProgramArguments</key><array>
       <string>/bin/zsh</string><string>-lc</string>
       <string>cd "/RUTA/AL/PROYECTO" &amp;&amp; set -a &amp;&amp; . ./.env.backup &amp;&amp; set +a &amp;&amp; pnpm backup:scheduled</string>
     </array>
     <key>StartCalendarInterval</key><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>0</integer></dict>
     <key>StandardOutPath</key><string>/tmp/nci-respaldo.log</string>
     <key>StandardErrorPath</key><string>/tmp/nci-respaldo.log</string>
   </dict></plist>
   ```

   ```bash
   launchctl load ~/Library/LaunchAgents/com.nci.respaldo.plist
   ```

   Si el equipo está dormido, corre al despertar; si está apagado, no corre. El mantenimiento diario de la nube avisa
   cuando el último respaldo correcto tiene más de 26 horas.

**Límite conocido:** volcar los datos sobre un proyecto **nuevo** tras un desastre es manual (cargar el SQL descifrado
con `psql`, subir los archivos con una herramienta S3 y ejecutar `infra/supabase/harden.sql`). No está ensayado, así que
las 8 horas de recuperación no están demostradas para ese caso.

## B. Alertas

1. En Vercel, proyecto → Settings → Environment Variables: agregue `OPS_ALERT_EMAIL` (Production) y vuelva a
   desplegar. Compruebe que las variables `MAIL_*` existen: sin ellas no sale ningún correo.
2. Cree una cuenta en un monitor con plan gratuito que permita uso comercial (p. ej. UptimeRobot; revise sus
   [condiciones](https://help.uptimerobot.com/en/articles/11604710-who-should-use-uptimerobot-s-free-plan)).
3. Cree dos monitores HTTP que esperen 200, con su correo como contacto:
   - `https://<dominio>/api/internal/liveness` — la aplicación responde.
   - `https://<dominio>/api/internal/health?scope=core` — base de datos y archivos (existe después de fusionar el lote
     8). Sin `?scope=core` hoy daría siempre 503 por el antivirus.
4. Pruebe el aviso con un tercer monitor hacia una dirección que no exista, confirme que llega el correo y bórrelo.
