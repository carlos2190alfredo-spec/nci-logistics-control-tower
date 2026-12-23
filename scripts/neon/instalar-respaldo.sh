#!/bin/bash
# Deja el respaldo diario instalado fuera de ~/Documents (macOS no deja a launchd leer esa carpeta).
# Uso: bash scripts/neon/instalar-respaldo.sh <archivo con SEED y claves de cifrado>
set -euo pipefail
ORIGEN="$(cd "$(dirname "$0")/../.." && pwd)"
CLAVES="$1"
DEST="$HOME/nci-lct-respaldo"
RAMA="$(git -C "$ORIGEN" rev-parse --abbrev-ref HEAD)"
if [ ! -d "$DEST/.git" ]; then
  git clone -q --branch "$RAMA" "$(git -C "$ORIGEN" remote get-url origin)" "$DEST"
else
  git -C "$DEST" pull -q --ff-only
fi

set -a; . "$ORIGEN/.env.neon"; . "$CLAVES"; set +a
. "$ORIGEN/scripts/neon/entorno.sh" >/dev/null
R2="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
umask 077
{
  echo "APP_ENV='staging'"
  echo "DATABASE_URL='postgresql://nci_app:${NCI_APP_PASSWORD}@${NEON_HOST}/${NEON_DB}?sslmode=require'"
  echo "BACKUP_DATABASE_URL='${NEON_OWNER_URL}'"
  echo "BACKUP_PG_TOOLS='docker'"
  echo "BACKUP_ENCRYPTION_KEY='${BACKUP_ENCRYPTION_KEY}'"
  echo "MINIO_ENDPOINT='${R2}'"
  echo "MINIO_ACCESS_KEY='${R2_APP_ACCESS_KEY_ID}'"
  echo "MINIO_SECRET_KEY='${R2_APP_SECRET_ACCESS_KEY}'"
  echo "MINIO_BUCKET='nci-lct-staging'"
  echo "STORAGE_REGION='auto'"
  echo "BACKUP_OFFSITE_ENDPOINT='${R2}'"
  echo "BACKUP_OFFSITE_BUCKET='nci-lct-respaldos'"
  echo "BACKUP_OFFSITE_ACCESS_KEY_ID='${R2_BACKUP_ACCESS_KEY_ID}'"
  echo "BACKUP_OFFSITE_SECRET_ACCESS_KEY='${R2_BACKUP_SECRET_ACCESS_KEY}'"
  echo "BACKUP_OUTPUT_DIR='${DEST}/backups'"
  echo "BACKUP_KEEP='30'"
} > "$DEST/.env.backup"
chmod 600 "$DEST/.env.backup"

(cd "$DEST" && DATABASE_URL="postgresql://x:x@localhost:5432/x" pnpm install --frozen-lockfile >/dev/null)

PLIST="$HOME/Library/LaunchAgents/com.nci.respaldo-logistica.plist"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.nci.respaldo-logistica</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string><string>${DEST}/scripts/neon/respaldo.sh</string>
  </array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>${DEST}/respaldo.log</string>
  <key>StandardErrorPath</key><string>${DEST}/respaldo.log</string>
</dict></plist>
PL
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "Instalado: respaldo diario a las 13:00 en $DEST"
