# ADR-088 — Recuperar el acceso sin abrir puertas para robar cuentas

Fecha: 2026-12-29. Estado: aceptado (en rama, sin fusionar). Sin migración propia (usa la de ADR-087), sin variables ni dependencias nuevas.

## Contexto

Quien perdía el teléfono y los códigos se quedaba fuera, un correo de propietario mal escrito no se podía corregir y nadie podía cambiar su propio correo. Las tres cosas son también las vías habituales para quedarse con una cuenta ajena.

## Decisión

### Reiniciar la verificación en dos pasos

- La plataforma (super administrador) sobre cualquier cuenta menos la propia. Un administrador de empresa solo sobre quien pertenece **únicamente** a su empresa, no tiene rol de plataforma y no tiene un rol que él no pueda otorgar (misma jerarquía que al editar usuarios). Nunca sobre sí mismo.
- Pide confirmar la identidad (ADR-078), tiene límite por hora, cierra las sesiones de la persona, anula un cambio de correo pendiente, la avisa por correo y queda en la auditoría de cada empresa afectada. Los intentos negados también se anotan.

### Teléfono nuevo tras un código de recuperación

El teléfono anterior vale hasta que el nuevo demuestre un código. Pide la contraseña y una constancia de que en esa sesión se usó un código de recuperación. El secreto nuevo no se guarda antes de confirmarse: viaja cifrado y ligado a la cuenta y la sesión. Al confirmar se renuevan los códigos, se quitan las llaves y se cierran las demás sesiones.

### Correo

- **Propio:** pide identidad reciente; en la base solo el hash del enlace, 60 minutos, un solo uso. Confirmar exige además la sesión de la misma cuenta, para que un enlace enviado a una dirección mal escrita no sirva a un desconocido. Se avisa a la dirección anterior al pedirlo y al cambiarlo; al cambiarlo se cierran las sesiones. Con una dirección ocupada la respuesta es la misma y no se envía enlace. Cambiar o restablecer la contraseña anula el cambio pendiente.
- **Del propietario, desde la plataforma:** solo super administrador; nunca sobre cuentas compartidas con otra empresa o del personal. La cuenta pierde contraseña, sesiones, segundo factor y enlaces anteriores.

### Empresa suspendida y plataforma

- Solo cuentan las empresas activas al entrar; sin ninguna, `/sin-acceso` explica el motivo.
- Las cifras de la plataforma salen de todas las empresas; la lista de primeros pasos es solo la del Resumen.
- Las acciones de la plataforma sobre una empresa se auditan con su `tenantId`, sin copiar las notas internas.

## Consecuencias

- Un administrador no puede ayudar a quien trabaja en dos empresas: tiene que pedirlo a la plataforma.
- Quien escribe mal su correo nuevo no pierde nada: el anterior sigue valiendo hasta confirmar.

## Adenda 2026-12-29 (revisión de seguridad)

- **Corregir el correo del propietario** anula, en la misma transacción, las invitaciones sin usar que envió esa cuenta, y deja «último ingreso» en blanco para poder reenviar el acceso. Antes de confirmar, el soporte ve lo que se creó desde la cuenta (usuarios, invitaciones usadas, accesos al portal, integraciones): eso no se borra solo, se revisa. La corrección y quien invita toman el mismo bloqueo de la empresa, y quien invita vuelve a comprobar su correo: una invitación que se cruza no se guarda.
- **Enlaces y sesiones que se cruzan con un cambio:** un enlace de contraseña solo se crea si la cuenta sigue teniendo el correo al que se va a enviar, y entrar vuelve a comprobar contraseña y correo, con la cuenta bloqueada, en la misma transacción que crea la sesión. Sin cambios de esquema.
- **Nombre y teléfono** son de la cuenta, no de una empresa: `user.name_changed` y `mfa.phone_replaced` se anotan en cada empresa de la persona, el nombre se cambia como mucho tres veces al día y la actividad muestra el correo del autor (no el del personal de la plataforma).
- **No revelar:** los correos del cambio propio salen después de responder y un fallo de envío no cambia la respuesta (si el enlace no llega, se pide de nuevo); el reinicio negado por cuenta compartida o de plataforma responde lo mismo, y el motivo queda en el registro interno; una empresa suspendida solo lleva a `/inicio` a quien pertenece a ella.
