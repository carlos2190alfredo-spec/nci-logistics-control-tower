# ADR-087 — Completar la plataforma: base de datos, despacho, incidencias, portal y conductor

Fecha: 2026-12-29. Estado: aceptado (sin fusionar). Una migración; sin variables, dependencias ni integraciones nuevas.

## Contexto

El 2026-12-29 el dueño pidió terminar la programación de toda la plataforma antes de probarla. La lista salió de cuatro
revisiones de código contra los documentos de planificación y está en `docs/PLAN_PLATAFORMA_COMPLETA.md`. Cuentas y
acceso tienen su registro en ADR-088, y la ficha del viaje con las exportaciones en ADR-090.

## Migración `20261229000000_complete_platform`

Solo añade: no modifica ni borra filas.

- `equipment.plate`, única por empresa.
- `file_attachments.container_id` y `hazmat_shipment_id`, con el disparador que exige la misma empresa (ADR-064).
- `users.pending_email`, `pending_email_token_hash` y `pending_email_expires_at`: cambio de correo pendiente; del enlace
  solo se guarda el hash.
- `user_notices` (avisos dentro de la aplicación) y `expiry_reminders` (recordatorios ya enviados), ambas con RLS.

Antes de publicar hay que aplicarla en la base de la nube, con respaldo previo y aprobación del dueño.

## Despacho e incidencias

- Un documento marcado «bloquea el despacho» frena también cuando es de la empresa, del cliente o del contenedor del
  viaje, al asignar y al cambiar en ruta. Solo lo levanta una excepción de cumplimiento del viaje. Los tipos en los que no
  tendría efecto no ofrecen la casilla.
- Las excepciones se eligen de una lista y el servidor valida el viaje o el activo.
- Las incidencias guardan tipo y gravedad, con señal y sin señal. Sin señal y sin gravedad quedan en «Media»; un tipo
  desconocido queda como «Otro».
- Vacaciones, incapacidad y horario **avisan**, no bloquean (criterio del dueño para lo operativo).
- Carga peligrosa: no se asignan conductor, cabezal ni cisterna distintos de los aprobados. Se compara por código o placa;
  los campos vacíos de la orden no cuentan.

## Portal, conductor y contenedores

- El cliente ve el estado del servicio, no las notas internas; ve nombre del conductor, código y placa solo de sus viajes
  no cancelados.
- El contenedor se crea al aceptar la solicitud o crear el viaje, solo con el módulo Contenedores; si el mismo número del
  cliente ya estaba sin viaje, se enlaza. **Cancelar un viaje deja abierto su contenedor**, porque puede seguir en patio.
- Al rechazar una evidencia se crea un aviso al conductor. El correo solo sale si la empresa activó los correos a
  conductores, y no incluye el motivo.

## La salida del viaje

Lo revisado al asignar se repite al salir (hacia el origen y, ya cargado, hacia el destino), con señal y al sincronizar,
porque después puede vencer o añadirse un documento, abrirse una orden de taller, cambiar el cliente o enlazarse carga
peligrosa. Hay una sola regla (`departureProblem`, sobre las filas de `getTripsBlockers`), así que la tarjeta del viaje
nombra lo mismo que frena.

| Frena la salida | Lo levanta |
| --- | --- |
| Documento que bloquea, o exigido por una regla, del conductor, el cabezal o el equipo | Excepción de cumplimiento del viaje o del activo |
| Documento que bloquea de la empresa, el cliente o el contenedor | Excepción de cumplimiento del viaje |
| Orden de taller abierta que bloquea el cabezal o el equipo | Excepción de mantenimiento del viaje o del activo |
| Carga peligrosa sin aprobar | Nada |
| Carga peligrosa aprobada para otro conductor, cabezal o cisterna | Excepción de cumplimiento del viaje |
| Carga peligrosa aprobada que dejó de cumplir (venció o se rechazó un documento de la orden) | Nada: como al despachar la orden |

- La disponibilidad y la autorización por tipo de servicio se miran al asignar; al salir no.
- El reintento de una entrega fallida (`DELIVERY_FAILED` → `IN_TRANSIT`) no se vuelve a revisar, porque la carga ya salió.
- Con el viaje asignado y sin salir cargado, desenlazar la orden, pasarla a otro viaje, cancelarla o cerrarla exige poder
  aprobar despachos (`tenant.hazmat.approve`): de otro modo, quien no aprueba quitaba el freno.

## Lo que no cambia

Suspender, archivar o cambiar el plan de una empresa sigue sin pedir confirmación de identidad (decisión del dueño del
2026-12-24, ADR-078), aunque una revisión de seguridad lo sugirió.
