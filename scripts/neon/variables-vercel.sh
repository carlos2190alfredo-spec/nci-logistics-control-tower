#!/bin/bash
# Deja en el portapapeles las variables de Neon y R2 para pegarlas en Vercel. No imprime valores.
cd "$(dirname "$0")/../.." || exit 1
( source scripts/neon/entorno.sh
  pool="${NEON_HOST/./-pooler.}"
  printf '%s\n' \
    "DATABASE_URL=postgresql://nci_app:${NCI_APP_PASSWORD}@${pool}/${NEON_DB}?sslmode=require&pgbouncer=true&connection_limit=1&connect_timeout=15" \
    "MINIO_ENDPOINT=https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com" \
    "MINIO_ACCESS_KEY=${R2_APP_ACCESS_KEY_ID}" \
    "MINIO_SECRET_KEY=${R2_APP_SECRET_ACCESS_KEY}" \
    "MINIO_BUCKET=nci-lct-staging" \
    "STORAGE_REGION=auto" ) | pbcopy
echo "$(pbpaste | cut -d= -f1 | tr '\n' ' ')"
