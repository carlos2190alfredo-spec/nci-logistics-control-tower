# Se carga con `source`. Define funciones para hablar con Neon y Supabase sin imprimir contraseñas.
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
set -a; . "$RAIZ/.env.neon"; . "${ENV_STAGING:-$HOME/Documents/Logistic Software/.env.staging.local}"; set +a
if [[ "$NEON_OWNER_URL" =~ ^postgresql://([^:]+):([^@]+)@([^/]+)/([^?]+) ]]; then
  NEON_USER="${BASH_REMATCH[1]}" NEON_PASS="${BASH_REMATCH[2]}" NEON_HOST="${BASH_REMATCH[3]}" NEON_DB="${BASH_REMATCH[4]}"
fi
_psql() { docker run --rm -i -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e NCI_APP_PASSWORD postgres:17-alpine psql -X -v ON_ERROR_STOP=1 "$@"; }
neon_owner() { PGHOST="$NEON_HOST" PGPORT=5432 PGUSER="$NEON_USER" PGPASSWORD="$NEON_PASS" PGDATABASE="$NEON_DB" PGSSLMODE=require _psql "$@"; }
neon_app() { PGHOST="$NEON_HOST" PGPORT=5432 PGUSER=nci_app PGPASSWORD="$NCI_APP_PASSWORD" PGDATABASE="$NEON_DB" PGSSLMODE=require _psql "$@"; }
supabase() { PGHOST=aws-1-us-east-1.pooler.supabase.com PGPORT=5432 PGUSER=nci_app.khedaunvwzjduxmlufun PGPASSWORD="$STAGING_DB_PASSWORD" PGDATABASE=postgres PGSSLMODE=require _psql "$@"; }
