#!/bin/bash
# Restaura en la base de destino el respaldo cifrado. Uso: restaurar.sh <respaldo.sql.enc>
# Entorno: PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE (rol nci_app, conexión directa) y BACKUP_ENCRYPTION_KEY.
set -euo pipefail
enc="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/../.."
umask 077
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
IN="$enc" OUT="$tmp/r.sql" pnpm exec tsx -e "require('./scripts/backup/crypto').decryptFile(process.env.IN,process.env.OUT)"
# El esquema public ya existe en Neon y nci_app no es su dueño.
sed -E '/^(DROP SCHEMA IF EXISTS public;|CREATE SCHEMA public;|COMMENT ON SCHEMA public .*)$/d' "$tmp/r.sql" |
  docker run --rm -i ${DOCKER_NET:-} -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE \
    postgres:17-alpine psql -X -q -v ON_ERROR_STOP=1 --single-transaction >/dev/null
echo "Restauración terminada sin errores"
