# ADR-076 — Un código TOTP sirve una sola vez

Fecha: 2026-12-23 · Estado: **Aceptado** (PR #46 fusionado y desplegado; migración aplicada en Neon el 2026-12-24, dato de la sesión principal). Cierra lo que quedaba de SEG-07 (ADR-061, ADR-070, ADR-074): un código aceptado seguía sirviendo mientras estaba vigente.

## Decisión
- `user_mfa_secrets.last_totp_step` (entero, opcional) guarda el **paso de 30 s del último código aceptado**. Solo se acepta un código de un paso **posterior** (RFC 6238 §5.2).
- **Canje atómico:** un solo `UPDATE ... WHERE last_totp_step IS NULL OR last_totp_step < paso`. PostgreSQL vuelve a evaluar la condición con la fila bloqueada, así que de varias peticiones simultáneas entra una.
- Todo pasa por `verifyMfaCode`: acceso, desactivar MFA, regenerar códigos de recuperación, revalidar, y alta y baja de llaves (ADR-074). La función que solo comparaba (`verifyTotpCode`) se retira y queda `matchTotpStep`, que devuelve el paso.
- El código con el que se **activa** el MFA también queda gastado. De paso, dos activaciones simultáneas ya no crean dos juegos de códigos de recuperación.
- Es **por cuenta**. Códigos de recuperación (ya eran de un solo uso) y llaves no cambian.
- En las acciones que piden contraseña y código, la contraseña se comprueba antes: con una equivocada no se gasta el código.
- Los mensajes dicen «incorrecto o ya usado» y que se espere el siguiente. Un intento repetido deja `mfa totp code already used` en los registros, además de la auditoría de fallo que ya existía.

## Se descartó
- **Tabla de códigos usados** (cuenta, paso): permitiría usar después un paso anterior no gastado, pero pide limpieza periódica y no aporta a la persona.
- **Desactivar la regla en pruebas** con una variable de entorno: sería un interruptor para saltarse la protección. Las E2E, que comparten secreto, borran la marca en la base local antes de escribir un código (`totpCodeFor` en `tests/e2e/helpers/auth.ts`).

## Consecuencias
- Quien acaba de entrar y quiere confirmar otra cosa **espera al código siguiente** (hasta 30 s).
- Con un teléfono adelantado, tras usar su código no se acepta uno de un reloj correcto hasta que ese paso quede atrás (menos de un minuto).
- Desactivar y volver a activar crea un secreto y una fila nuevos: empieza sin marca.
- La migración se aplica **antes** de fusionar. Con el código nuevo y sin la columna **no puede entrar nadie**, tampoco las cuentas sin MFA (ensayado en local). Pasos y vuelta atrás: `docs/MERGE_PLAN_ADR076.md`.
