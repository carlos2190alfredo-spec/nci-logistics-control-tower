#!/bin/bash
# Apunta las variables de Vercel (Production y Preview) a Neon y R2. Requiere `vercel link` y sesión de Vercel.
# Los valores salen de .env.neon y viajan por la entrada estándar: no se imprimen.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/neon/entorno.sh
poner() { # nombre entorno valor
  if printf '%s' "$3" | npx -y vercel@latest env update "$1" --environment "$2" --yes >/dev/null 2>&1; then
    echo "$1 ($2): actualizada"
  else
    echo "$1 ($2): FALLO"; return 1
  fi
}
poner DATABASE_URL production "postgresql://nci_app:${NCI_APP_PASSWORD}@${NEON_HOST/./-pooler.}/${NEON_DB}?sslmode=require&pgbouncer=true&connection_limit=1&connect_timeout=15"
poner MINIO_ENDPOINT production "https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
poner MINIO_ACCESS_KEY production "$R2_APP_ACCESS_KEY_ID"
poner MINIO_SECRET_KEY production "$R2_APP_SECRET_ACCESS_KEY"
poner MINIO_SECRET_KEY preview "$R2_APP_SECRET_ACCESS_KEY"
poner STORAGE_REGION production auto
