#!/bin/bash
# Guarda en .env.neon lo que el dueño copie. La clave va del portapapeles al archivo sin mostrarse.
# Uso: guardar-clave.sh VARIABLE "Nombre en pantalla" 'expresión regular'
cd "$(dirname "$0")/../.." || exit 1
var="$1"; nombre="$2"; patron="$3"
for intento in 1 2 3; do
  r=$(osascript -e "button returned of (display dialog \"En Chrome, pulsa el botón de COPIAR junto a «$nombre».\n\nDespués pulsa «Ya copié».\" with title \"Guardar clave\" buttons {\"Cancelar\",\"Ya copié\"} default button \"Ya copié\" giving up after 540)" 2>/dev/null)
  [ "$r" = "Ya copié" ] || { echo "$var: cancelado o sin respuesta"; exit 1; }
  valor=$(pbpaste | tr -d '[:space:]')
  if [[ "$valor" =~ $patron ]]; then
    VALOR="$valor" VAR="$var" perl -pi -e 's/^\Q$ENV{VAR}\E=.*/$ENV{VAR}=\x27$ENV{VALOR}\x27/' .env.neon
    printf '' | pbcopy
    echo "$var: guardada (${#valor} caracteres)"; exit 0
  fi
  osascript -e "display dialog \"Lo copiado no parece «$nombre». Copia otra vez.\" buttons {\"OK\"} default button 1 giving up after 60" >/dev/null 2>&1
done
echo "$var: no se pudo guardar"; exit 1
