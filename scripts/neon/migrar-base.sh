#!/bin/bash
# Crea nci_app en Neon, respalda Supabase (solo lectura), restaura y compara conteos. Se ejecuta en la raíz del repo.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/neon/entorno.sh
salida="$(mktemp -d)"
neon_owner < scripts/neon/rol.sql
neon_owner -At -c "select 'miembro de: '||coalesce(string_agg(r.rolname,','),'ninguno') from pg_auth_members m join pg_roles r on r.oid=m.roleid join pg_roles u on u.oid=m.member where u.rolname='nci_app'" </dev/null
BACKUP_DATABASE_URL="postgresql://nci_app.khedaunvwzjduxmlufun:${STAGING_DB_PASSWORD}@aws-1-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require" BACKUP_PG_TOOLS=docker pnpm backup:postgres </dev/null 2>&1 | grep -E "Dump|Manifest"
enc=$(ls backups/*/postgres-*.sql.enc | tail -1)
PGHOST="$NEON_HOST" PGPORT=5432 PGUSER=nci_app PGPASSWORD="$NCI_APP_PASSWORD" PGDATABASE="$NEON_DB" PGSSLMODE=require scripts/neon/restaurar.sh "$enc" </dev/null
supabase -q -At < scripts/neon/conteos.sql > "$salida/origen.txt"
neon_app -q -At < scripts/neon/conteos.sql > "$salida/destino.txt"
diff "$salida/origen.txt" "$salida/destino.txt" && echo "CONTEOS IGUALES ($(wc -l < "$salida/origen.txt") líneas)"
grep -E 'tenants|users\||documents|indices|RLS' "$salida/destino.txt" | tr '\n' ' '; echo
