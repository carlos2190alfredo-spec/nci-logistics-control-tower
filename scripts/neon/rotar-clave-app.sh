#!/bin/bash
# Cambia la contraseña de nci_app en Neon y en .env.neon sin mostrarla.
set -euo pipefail
cd "$(dirname "$0")/../.."
nueva="$(openssl rand -hex 24)Aa1"
source scripts/neon/entorno.sh
printf '\\getenv clave NCI_APP_PASSWORD\nALTER ROLE nci_app PASSWORD :%s;\n' "'clave'" | NCI_APP_PASSWORD="$nueva" neon_owner -q
NUEVA="$nueva" perl -pi -e 's/^NCI_APP_PASSWORD=.*/NCI_APP_PASSWORD=$ENV{NUEVA}/' .env.neon
source scripts/neon/entorno.sh
neon_app -At -c "select 'conecta como '||current_user" </dev/null
