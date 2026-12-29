# ADR-078 — Confirmar la identidad antes de cambiar roles, activar integraciones y anular

Fecha: 2026-12-24. Estado: aceptada (decisión del dueño del 2026-12-23; PR #49). Sin migración.
Cierra SEG-08. Completa ADR-019 y usa ADR-074 (huella o llave) y ADR-076 (código de un solo uso).

## Contexto
ADR-019 definió una ventana de 15 minutos y `requireRecentMfaOrPasswordAction`, pero ninguna acción la usaba. Además
miraba la cuenta y no la sesión: confirmar en un aparato habría servido a una sesión robada en otro.

## Decisión
1. **Regla, en el servidor.** `requireRecentIdentity()` (`src/lib/server/recent-identity.ts`, sin `"use server"`) va
   dentro de cada acción delicada, **después** de autorizar rol, empresa y módulo. Si la sesión no demostró quién es en
   los últimos 15 minutos, la acción no hace nada y devuelve `{ status: "error", reauth: { mfa, passkey } }`.
2. **Por sesión.** La constancia es una fila de `mfa_challenges` (`purpose` `login` o `reauth`, `completedAt`) de esa
   sesión. Lo confirmado en otra sesión de la misma cuenta no vale.
3. **Entrar cuenta.** Deja constancia el acceso con contraseña (cuentas sin segundo factor) o al completar el segundo
   factor (código, recuperación o llave). Quien acaba de entrar no ve ninguna pregunta. Con la contraseña sola de una
   cuenta con MFA no hay constancia.
4. **Con qué se confirma.** Con segundo factor: código del autenticador, código de recuperación o huella/llave (desafío
   propio, `purpose` `reauth`; el de acceso no sirve). Sin segundo factor: contraseña. No hay llaves sin código activo
   (ADR-074), así que ninguna cuenta queda sin forma de confirmar. Intentos: el mismo cupo que gestionar MFA (10 en 15
   minutos), auditoría `auth.identity_confirmed` y `mfa.reauth_failed`.
5. **Código ya usado (ADR-076).** El rechazo dice que el código es incorrecto o ya se usó y que se espere el siguiente
   (hasta 30 segundos). Dentro de la ventana no se vuelve a pedir nada.
6. **Gestionar MFA** (desactivar, regenerar códigos, alta y baja de llaves) sigue pidiendo contraseña y código cada vez;
   al superarlo deja constancia.
7. **Activar MFA** exige la confirmación: si no, quien tuviera una sesión abierta ajena podría poner su propio
   autenticador y usarlo para confirmar. La pantalla de configuración pide la contraseña antes de mostrar el QR.
8. **Pantalla.** `ServerForm` abre una ventana cuando la respuesta trae `reauth` y, confirmada, repite el envío con los
   mismos datos. La pantalla no decide nada.

## Inventario

| Categoría | Acción de servidor | Cuándo pide |
|---|---|---|
| Roles y accesos | `createTenantUserAction`, `updateTenantUserAction`, `toggleMembershipAction` | siempre |
| | `createInvitation` | siempre |
| | `createCustomerUserAction`, `setCustomerAccessActiveAction` | siempre |
| | `createTenantFullAction` (nombra propietario) | siempre (antes de validar el formulario) |
| Integraciones | `saveIntegrationConfigAction` | siempre |
| | `toggleIntegrationAction` | solo al encender |
| | `setExternalAiConsentAction` | solo al conceder |
| | `toggleAiSettingAction` | solo si al encender se reanuda el envío a un tercero ya permitido |
| Anular | `voidFinancialEntryAction`, `annulBillingMarkAction` | siempre |
| | `transitionTripAction` | solo a `CANCELLED` |
| | `transitionMaintenanceOrderAction` | solo `cancel` |
| Para que no se pueda saltar | `activateMfaAction` | siempre |

**Rutas de API:** ninguna entra en las tres categorías. La sincronización sin señal solo registra incidentes, crea
conductores y avanza pasos del conductor, que no incluyen cancelar.

## Fuera, y por qué
- **Cortar un acceso nunca se frena:** revocar un enlace de seguimiento o una invitación, apagar una integración, retirar
  el permiso de IA, cerrar sesiones, retirar un teléfono o el permiso de ubicación. Desactivar a una persona sí pide
  confirmación, porque es cambiar su rol y la misma acción la reactiva.
- **No son de las tres categorías; el dueño decidió el 2026-12-24 dejarlas sin confirmación:** aprobar una excepción de cumplimiento
  (`approveComplianceExceptionAction`); suspender, archivar o reactivar una empresa, cambiar su plan o sus datos y
  reiniciar la demostración (plataforma).
- **Otras:** `setTenantModuleAction` (pantallas, no integraciones; incluye seguimiento y posición), vincular un conductor
  con un usuario, reenviar un enlace de acceso, probar una integración, importar catálogos, el correo de soporte, iniciar
  una sesión de soporte, cancelar o rechazar una solicitud de cliente, rechazar una evidencia, descartar un mensaje,
  reasignar y reprogramar.

## Consecuencias
- Cancelar un viaje desde la oficina puede pedir un código o contraseña si la persona entró hace más de 15 minutos.
- Desactivar a alguien con urgencia también lo pide.
- `mfa_challenges` guarda una fila por acceso y por confirmación. El mantenimiento diario borra las que llevan más
  de 24 horas creadas, vencidas y (si se completaron) completadas (`pruneExpiredRecords`, `MFA_CHALLENGE_RETENTION_MS`).
  La constancia solo vale 15 minutos y la historia de accesos y confirmaciones queda en `audit_logs`. No pide migración.
- Las sesiones abiertas antes del despliegue no tienen constancia: la primera acción delicada la pedirá.
- Una acción delicada nueva debe llamar a `requireRecentIdentity()` y añadirse a la lista de
  `src/lib/server/recent-identity.test.ts`.

## Alternativas descartadas
- Comprobarlo en el proxy o en la pantalla: no protege una llamada directa a la acción.
- Pedirlo en cada acción: fatiga, y con códigos de un solo uso obligaría a esperar entre una y otra.
- Guardar la marca en `sessions`: pide migrar Neon; `mfa_challenges` ya existe para esto (ADR-019).

## Adenda 2026-12-27 (ADR-085)

También piden confirmar identidad: reenviar una invitación (`resendInvitation`), cambiar la contraseña (`changePasswordAction`) y cambiar los límites de un plan (`updatePlanLimitsAction`).

## Adenda 2026-12-28 (ADR-086)

También piden confirmar identidad: publicar un texto legal (`publishLegalDocumentAction`), cambiar el estado de
suscripción de una empresa y crear o reiniciar la demostración desde la plataforma (el reinicio estaba fuera por
decisión del 2026-12-24; al darle botón se le puso el freno).

## Adenda 2026-12-29 (revisión de seguridad)

También piden confirmar identidad suspender, archivar y reactivar una empresa (`changeTenantStatusAction`) y cambiar su plan (`changeTenantPlanAction`), desde la plataforma. Para esas acciones sustituye a la decisión del 2026-12-24 anotada arriba. Cambiar los datos de la empresa sigue sin pedirlo.
