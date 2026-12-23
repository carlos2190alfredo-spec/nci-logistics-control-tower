# ADR-074 — Huella o llave de acceso (WebAuthn) como segundo factor

Fecha: 2026-12-23 · Estado: **Aceptado** (rama en PR, sin fusionar). Cierra el punto de backlog MFA-VULN-008 (WebAuthn como segundo factor; `MFA_SECURITY_AUDIT.md` usa ese mismo número para otro hallazgo ya resuelto). Complementa ADR-018 y ADR-019.

## Decisión
- La llave es un segundo factor **adicional** al código TOTP. TOTP y códigos de recuperación no cambian, y sin TOTP activo no se registra ninguna llave. Así nadie queda con un único factor sin códigos de recuperación y las reglas de «rol que exige MFA» siguen igual.
- Librería `@simplewebauthn/server` y `@simplewebauthn/browser` 14.2.1 (MIT, sin servicio externo ni clave). Exige Node 22 o superior; CI usa Node 24.
- **Entrada:** contraseña → sesión pendiente (`PARTIAL_MFA_PENDING`) → código, código de recuperación **o** llave. No hay entrada sin contraseña.
- **Alta:** pide otra vez la contraseña **y** el código del autenticador.
- **Baja:** contraseña y código del autenticador **o** un código de recuperación (que se gasta), porque lo habitual es haber perdido el teléfono. Cierra las demás sesiones de la cuenta. Máximo 10 llaves por cuenta.
- **Intentos:** 10 cada 15 minutos, con los mismos nombres de límite que el TOTP desde el PR #33 (`auth.mfa.manage` para volver a pedir contraseña o código, `auth.mfa.verify` para entrar), así se cuentan juntos. Al empezar por `auth.` fallan **cerrados** si no se pueden contar.
- Activar un TOTP nuevo borra cualquier llave anterior. Si las llaves no se pueden leer, la pantalla de verificación sigue ofreciendo el código.
- **Repetición del desafío:** cada desafío queda ligado a cuenta, sesión y propósito, vence en 5 minutos, solo vale el último y se consume antes de verificar con una actualización condicional. El contador de la llave solo avanza.
- **Dominio:** el `rpID` y el origen salen de la URL pública configurada (`NEXT_PUBLIC_APP_URL`), nunca de la cabecera `Host`.
- Desactivar el TOTP o reclamar una cuenta sin reclamar borra sus llaves. Restablecer la contraseña **no** las borra (igual que el TOTP).
- Atestación «none» y verificación de usuario «preferred»: es un segundo factor tras la contraseña, y así valen también llaves de seguridad sin PIN.
- **Auditoría:** `mfa.passkey_registered`, `mfa.passkey_removed`, `mfa.reauth_failed`, `mfa.login_verified_passkey`, `mfa.login_passkey_failed`.

## Consecuencias
- **Las llaves quedan atadas al dominio.** Si la plataforma cambia de dominio, hay que volver a registrarlas (el código TOTP sigue sirviendo).
- En una dirección distinta de la configurada (por ejemplo una vista previa de Vercel) la llave no funciona; el código sí.
- Dos tablas nuevas (`webauthn_credentials`, `webauthn_challenges`), con RLS. La migración se aplica **antes** de fusionar: desactivar o activar el TOTP también las toca.
- El proyecto de Vercel usa Node 22.x (leído el 2026-12-23), compatible con la librería.
- **Debilidad anterior que sigue abierta (SEG-07):** un código TOTP sirve más de una vez mientras está vigente, también para registrar una llave. Pide una columna para recordar el último usado.
- No probado con una huella o llave física: la E2E usa el autenticador virtual de Chromium y las pruebas de BD firman con claves ES256 generadas en la prueba.

## Decisiones del dueño (con propuesta)
| # | Pregunta | Propuesta |
|---|---|---|
| 1 | ¿Permitir la llave como único segundo factor (sin TOTP)? | No por ahora |
| 2 | ¿Exigir huella o PIN en el aparato (`userVerification: required`)? | No; revisar si se usa para aprobar acciones sensibles |
| 3 | ¿Habrá dominio propio pronto? Las llaves registradas en `*.vercel.app` no sirven en otro dominio | Fijarlo antes de pedir que la gente registre llaves |

## Despliegue en Neon

En Neon (ADR-075) esta migración se aplica con el rol `nci_app` por la conexión directa (sin `-pooler`). Las tablas nuevas activan RLS sin políticas: solo su dueño las usa. Si las crea el usuario propietario de Neon, `nci_app` no tendrá permisos sobre ellas (`scripts/neon/rol.sql` no concede privilegios por defecto). No probado contra Neon.
