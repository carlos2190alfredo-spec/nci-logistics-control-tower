# ADR-061 — Cuentas, alta de empresa y consentimiento

Fecha: 2026-12-11 · Estado: **en revisión (rama `fase5/lote2-cuentas`)** · **Sin migración** · Sin servicios nuevos ni costos.

## Contexto
Una auditoría local de `main` (`ceeb149`) encontró que una empresa podía adelantarse a otra con sus cuentas, que el texto de la IA decía lo contrario de lo que hacía el interruptor, y varios huecos menores de autenticación. Este ADR registra las decisiones D6 (correo que ya tiene cuenta: solo por invitación) y la parte de D7 que no necesita decidir si la IA externa se retira.

## Decisión
- **Cuentas (SEG-01).** El administrador de una empresa ya no elige la contraseña de nadie: la cuenta nueva nace con una contraseña aleatoria y la persona define la suya con el enlace del correo. Un correo que ya tiene cuenta nunca se vincula desde «Crear usuario» (`?error=account_exists`): se invita, y la invitación se acepta con la sesión de esa persona (mecanismo ya existente, ADR-038).
- **Propietario de una empresa nueva.** `planOwnerAccount` (puro, `account-claim-rules.ts`): correo sin cuenta se crea; cuenta *reclamada* (correo verificado, o contraseña restablecida por enlace) se vincula y conserva su contraseña y su MFA; cuenta *sin reclamar* se deja en blanco antes de entregarla (`resetUnclaimedAccount`: contraseña inutilizable, sin MFA ni códigos, sin enlaces ni sesiones) y recibe enlace para definir contraseña; el personal de la plataforma y las cuentas desactivadas se rechazan. Restablecer la contraseña por el enlace del correo ahora marca el correo como verificado.
- **MFA (SEG-02, SEG-05, SEG-07).** `mfa.ts` pierde `"use server"` (sus 12 funciones recibían `userId` sin sesión); una prueba estática exige que solo los `*actions.ts` lleven la directiva y que ninguna acción reciba `userId`/`actorId`. Activar el MFA cierra las demás sesiones y marca la actual como verificada. El canje de un código de recuperación es atómico.
- **Login (SEG-04, SEG-06).** Además del límite por correo: 120 intentos por minuto por IP y 10 fallos por cuenta en 15 minutos (`isRateLimited` solo lee; solo los fallos cuentan). Un correo inexistente ejecuta el mismo trabajo de contraseña que uno real.
- **Restablecer contraseña (CR-07).** La revocación de sesiones va en la misma transacción que el cambio.
- **IA externa (INT-02).** El interruptor «Motor IA» ya no autoriza el envío de datos a un tercero. Hace falta un **consentimiento aparte, solo del propietario**, con proveedor (DeepSeek), país (China) y datos (nombre de la empresa, totales de 30 días y nombres de conductores) a la vista; se guarda en `TenantAiSetting.config` y se audita. Sin él, `createAiProvider` nunca instancia el proveedor externo, aunque haya clave. El texto de la pantalla deja de afirmar que no hay IA externa. (INT-06: el contexto ya no cuenta alertas de otras empresas.)
- **Correo de soporte (INT-11).** Una empresa nueva nace con el correo de contacto (o el del propietario); se edita en Configuración. `soporte@nci.local` y `operaciones@nci.local` cuentan como «sin configurar»: no se envía hacia ellos (la notificación queda `FAILED` con el motivo `NO_RECIPIENT`) y el portal no los muestra.
- **Modo soporte (AUTZ-05).** Se retiran `startSupportModeAction` (sesión sin caducidad) y `createTenantAction` (sin uso). El formulario de `/platform` usa la acción con caducidad (30 min a 4 h), y ya no manda al usuario de plataforma a una página que lo devolvía al login. Solo quien la abrió o un super administrador cierra una sesión de soporte. Sigue siendo una constancia, no un acceso (decisión pendiente).

## Alternativas descartadas
- Retirar la IA externa ya: es la decisión D7 y es del dueño; el consentimiento aparte es válido en ambos casos y no destruye nada.
- Bloquear la cuenta tras N fallos de forma permanente: abre la puerta a bloquear a otra persona a propósito. Ventana de 15 minutos.
- Guardar el consentimiento en columnas nuevas: `config` ya existe y evita migrar.

## Límites y pendientes
- **Fuera de este lote:** AUTZ-04, AUTZ-06 y AUTZ-07 (hay que decidir si el mapa o las guardas mandan); SEG-07 en lo que exige una columna (TOTP reutilizable en su ventana) o límites por paso; SEG-08 (re-autenticación de ADR-019).
- **Efectos al desplegar:** las empresas con `soporte@nci.local` dejan de enviar correos de operaciones hasta configurar el suyo; las que tenían el «Motor IA» activo dejan de usar DeepSeek hasta que su propietario consienta; las sesiones de soporte abiertas sin caducidad en la nube necesitan un `UPDATE` aprobado. Antes de desplegar conviene mirar, en solo lectura y con permiso, si hay membresías no esperadas.
- No se probó en la nube.
