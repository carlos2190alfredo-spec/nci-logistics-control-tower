#!/bin/bash
# Respaldo diario de Neon + R2: cifrado, verificado y con copia en el bucket nci-lct-respaldos.
# Lo lanza launchd (ver scripts/neon/instalar-respaldo.sh). Lee .env.backup, que no va a Git.
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cd "$(dirname "$0")/../.." || exit 1
aviso() { osascript -e "display notification \"$1\" with title \"Respaldo NCI Logística\"" >/dev/null 2>&1; }
if ! docker info >/dev/null 2>&1; then
  open -ga Docker
  for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 5; done
fi
set -a; . ./.env.backup; set +a
echo "=== $(date '+%Y-%m-%d %H:%M') ==="
if pnpm backup:scheduled; then exit 0; fi
aviso "Falló el respaldo de hoy. Revise ~/nci-lct-respaldo/respaldo.log"
exit 1
