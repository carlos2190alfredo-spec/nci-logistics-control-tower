# ADR-085 — Pantallas que faltaban para operar sin tocar la base

Fecha: 2026-12-27. Estado: aceptado (en PR, sin fusionar). Sin migración, variables, dependencias ni envíos nuevos.

## Contexto

El inventario del 2026-12-26 encontró datos que solo se podían crear, no corregir, y piezas del modelo sin pantalla. El dueño pidió terminar de programar antes de demostrar.

## Decisión

### Viajes y portal

- **Corregir un viaje** (origen, destino, cliente, tipo de servicio, duración) solo antes de salir al origen, y solo quien puede crear viajes. Con cobro, movimientos o evidencia no cambian cliente ni servicio. El cliente tampoco cambia si lo pidió desde su portal o si el viaje tiene incidentes, contenedores, carga peligrosa o enlaces de seguimiento vigentes. Si cambia la ruta se borra la llegada estimada y las estimaciones quedan `STALE`.
- **Duración esperada** opcional (0,25 a 720 h; vacía, 1 h).
- **Servicios autorizados por conductor:** lista vacía = todos. La asignación ya lo exigía.
- **Paradas:** se editan antes de salir; el conductor las ve. Sin coordenadas, no generan estimación de ruta (ADR-058).
- **Fotos desde operaciones:** permiso nuevo `tenant.trips.attach` (Propietario, Administrador, Operaciones). Misma tubería que las del conductor; quedan internas y no se ligan a la entrega.
- **Avisos en el portal:** solo los dirigidos al cliente. No se añaden correos.
- **Importar CSV** de conductores y tarifas; lo que ya existe se omite.

### Administración y módulos

- Cambiar la contraseña con la sesión abierta (pide la actual; cierra las demás sesiones).
- Invitaciones: reenviar (emite un enlace nuevo; si el correo falla vale el anterior) y anular.
- Marca: nombre visible, color principal y pie de página. Los colores secundario y de acento no se ofrecen porque ninguna pantalla los usa; no hay logotipo (no existe la columna).
- Contenedores: cliente, viaje, BL y edición. Anular un cargo lo deja cerrado, en cero y no facturable, con el motivo (un estado propio pediría migración).
- Carga peligrosa: enlace a cliente y viaje y corrección de datos; cualquier cambio retira la aprobación. **Un viaje con una orden enlazada sin aprobar no se asigna ni reasigna**, sin excepción posible.
- Cumplimiento: se editan los datos; lo verificado vuelve a «Pendiente». **Un documento que está bloqueando el despacho no se puede editar de forma que deje de bloquear** (se registra el renovado y se reemplaza, ADR-064).
- Mantenimiento: se editan las órdenes abiertas.
- Plataforma: límites de cada plan. El de documentos solo avisa (ADR-084).
- El enlace «Portal cliente» solo aparece a quien puede entrar.

## Consecuencias

- Acciones nuevas en la matriz de permisos y en las etiquetas de auditoría.
- `resendInvitation`, `changePasswordAction` y `updatePlanLimitsAction` piden confirmar identidad (ADR-078); anular una invitación no, porque corta un acceso.
- El freno de carga peligrosa actúa al asignar; enlazar la orden después de asignar no detiene el avance del viaje.
