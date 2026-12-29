# Plan para completar la plataforma (2026-12-29)

Pedido del dueño: terminar la programación de toda la plataforma antes de probarla. La lista sale de cuatro revisiones de
código contra los documentos de planificación. Los servicios externos y lo que espera revisión legal quedan fuera.

Base común ya hecha: migración `20261229000000_complete_platform` (placa del equipo, fotos en contenedor y carga
peligrosa, cambio de correo, `user_notices`, `expiry_reminders`). **Nadie más cambia `prisma/schema.prisma`.**

## Tanda 1

### A. Despacho e incidencias
1. «Bloquea el despacho si vence» debe aplicar también a documentos de la empresa, del cliente y del contenedor del
   viaje; donde no pueda tener efecto, no se ofrece la casilla (`dispatch-gates.ts`, `compliance/page.tsx`).
2. Excepciones de despacho: elegir el activo o el viaje de una lista, y validar en el servidor.
3. Incidencias: elegir tipo (retraso, accidente, daño, mecánico, documentación, clima, otro) y gravedad al registrar,
   con señal y sin señal; la oficina escribe una descripción interna además del mensaje al cliente; tipo y gravedad se
   pueden corregir después; al guardar no salta al inicio.
4. Asignar, cambiar en ruta y reprogramar **avisan** (no bloquean) si el conductor tiene vacaciones, incapacidad o está
   fuera de horario; las ausencias se cargan por rango de fechas; «turno extra» anula la penalización de horario;
   «viajes activos hoy» cuenta los de hoy.
5. Carga peligrosa: no se despacha si conductor, cabezal o cisterna asignados difieren de los aprobados, ni al enlazar la
   orden después de asignar.
6. Conductores inactivos no aparecen al asignar. Las «Notas de asignación» se ven en la tarjeta del viaje.
7. La tarjeta de la solicitud muestra contacto y datos del contenedor.

### B. Cuentas, acceso y plataforma
1. Reiniciar la verificación en dos pasos de quien perdió teléfono y códigos: plataforma (cualquiera), y
   administrador de empresa solo sobre quien pertenezca únicamente a su empresa. Confirma identidad y audita.
2. Entrar con un código de recuperación permite registrar el teléfono nuevo.
3. Plataforma: corregir el correo del propietario y reenviar su acceso; mostrar el aviso de correo de bienvenida
   fallido y de soporte ajeno; reactivar una empresa archivada.
4. Pantallas de cuenta con regreso a la aplicación. Empresa suspendida: mensaje claro al entrar, y quien tiene otra
   empresa activa cae en la activa.
5. Mi cuenta: cambiar nombre y correo (confirmado desde la dirección nueva; `users.pending_email*`, solo el hash).
6. Inicio de plataforma con cifras correctas con más de 10 empresas y selector de soporte completo; indicadores de
   «Estado del sistema» correctos; una sola lista de primeros pasos (la del Resumen).
7. Auditoría de las acciones de plataforma sobre una empresa con su `tenantId`.
8. Comentarios: contadores correctos, error al enviar vacío, «No se arreglará» sin perderse, prioridad en español y
   editable por la plataforma; la plataforma ve cuántos hay abiertos.

## Tanda 2

### C. Viaje, historial, búsqueda, exportaciones y comprobante
1. Ficha del viaje (`trips/[tripId]`), también cerrado o cancelado, enlazada desde Historial y la búsqueda.
2. Buscador en contenedores, carga peligrosa, mantenimiento, cumplimiento, viajes y solicitudes; la búsqueda global
   incluye contenedores.
3. Historial con filtros (fechas, cliente, conductor, unidad, estado) y descarga de ese resultado.
4. Exportaciones completas: viajes por periodo con sus columnas, incidencias con seguimiento, facturado, cargos de
   contenedor, auditoría. La actividad de la empresa se pagina y filtra.
5. Comprobante de entrega con las fotos, la placa y los datos de la empresa (razón social, RUC, teléfono, dirección),
   que la empresa edita en Configuración.
6. Cargo de contenedor «En disputa».

### D. Portal del cliente, conductor y contenedores
1. La línea de tiempo del portal muestra el estado, no notas internas.
2. El cliente ve conductor y unidad de su viaje.
3. Portal: detalle de la solicitud, filtro por estado, datos de la carga, borrador y sus contactos.
4. El conductor ve contenedor, sello y booking, y en carga peligrosa ONU, clase, contactos de emergencia, ruta y horario.
5. Al aceptar una solicitud o crear el viaje se crea el contenedor con los datos ya escritos; la tarjeta del viaje
   muestra sus plazos y la carga peligrosa enlazada.
6. Si se rechaza la evidencia, el conductor se entera.
7. Pendiente de la tanda 1: la **salida** del viaje también revisa carga peligrosa (con señal y sin señal), porque hoy
   enlazar una orden sin aprobar a un viaje ya asignado no lo frena; y el semáforo de la tarjeta del viaje muestra los
   documentos que bloquean.

## Tanda 3

### E. Flota, mantenimiento, fotos y avisos
1. Mantenimiento: ver costo, proveedor, cierre y próximo servicio; fijar el próximo al completar; corregir o añadir el
   costo después, con motivo y auditoría.
2. Ficha de vehículo y equipo con sus documentos, órdenes y viajes; placa del equipo.
3. Fotos en contenedor (EIR, albarán) y carga peligrosa (hoja de seguridad).
4. Avisos dentro de la app con contador de no leídos y enlace (`user_notices`), incluidos los del conductor.
5. Recordatorio por correo de vencimientos (documentos, servicios, contenedores), apagado por defecto
   (`expiry_reminders`).
6. Alertas: reconocer y cerrar; ver si el mantenimiento diario corrió bien; alerta si una tarea falla.

### F. Entregar sin señal
El conductor registra receptor, firma y fotos sin señal y se envían al volver, sin duplicados.

## Fuera de esta ronda
- Servicios externos (antivirus y PDF, mapas/GPS, WhatsApp, IA, factura DGI, pagos, CRM, webhooks).
- Ubicación en vivo, consentimientos y textos legales (revisión legal).
- Días de demora y detención (falta confirmar la regla con la naviera); días libres en «Requiere atención» (ADR-086).
- Cuentas por cobrar (marcar facturas como cobradas): no estaba en los planes; se hace si el dueño la pide.
