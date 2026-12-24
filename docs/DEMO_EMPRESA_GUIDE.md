# Guía de la demostración con una empresa

Fecha: 2026-12-11. Para mostrar el sistema a **una** empresa, sobre el despliegue de pruebas que ya existe (sin costo nuevo, ver `PRODUCTION_LAUNCH_PLAN.md`, sección 0).

Los pasos salen de las pantallas y de las pruebas automáticas del proyecto. Lo que no se pudo probar en la nube con sesión se marca como **ensayar antes**.

## 1. Qué se muestra y qué no

| Se muestra | No se muestra |
|---|---|
| Solicitud del cliente en el portal, viaje, asignación, avance del conductor, incidencia, foto y firma de entrega, aprobación y POD en PDF | Subir PDF como evidencia (sin antivirus quedan retenidos: **solo fotos**) |
| App del conductor en el teléfono, también sin señal | GPS real, WhatsApp, factura electrónica DGI, cobro de suscripción |
| Clientes, lugares, flota, conductores, importación por CSV | Posición del conductor y seguimiento para el cliente final (módulos apagados; falta la revisión legal del consentimiento) |
| Búsqueda global (Ctrl/Cmd + K), actividad, reportes de cumplimiento y finanzas | Ruta con tiempo estimado: la hora de llegada se escribe a mano |

La empresa debe saber que es una demostración y que **no cargue datos sensibles**: todavía no hay política de privacidad publicada.

## 2. Preparación (1 hora, antes del día)

Hace el dueño, con su cuenta de plataforma y su MFA:

1. **Crear la empresa** en `/platform/tenants/new`: nombre, slug, plan **Professional** (cubre 40 usuarios y 50 vehículos) y el correo del propietario. **No marcar «demo»**: esa casilla activa un mapa de ejemplo.
2. El propietario recibe un correo con un enlace para poner su contraseña y activa su MFA. **Ensayar antes:** que el correo llegue; en la nube no hay constancia de un envío real probado.
3. Como propietario, en `/t/<slug>/admin/invitations` invitar a un **gerente de operaciones**, un **despachador** y un **conductor** (cada uno recibe un enlace de un solo uso).
4. En **Clientes**, crear al menos un cliente, abrirlo y usar **Acceso al portal** para dar acceso a una persona.
5. En **Flota**, agregar 2 o 3 vehículos y 1 equipo; en **Conductores**, crear al conductor y usar **Guardar vínculo** para unirlo a su cuenta; en **Lugares**, 3 o 4 direcciones. También se pueden importar por CSV.
6. Dejar apagados los módulos opcionales nuevos. Si se quiere mostrar **Rentabilidad**, **Mantenimiento** o **Cumplimiento**, encenderlos en Configuración y cargar antes algún dato, o saldrán vacíos.
7. Ensayo completo con las cuentas de la propia empresa, un día antes (sección 3 entera).

## 3. Guion de 20 minutos

| # | Quién | Qué se hace | Qué debe verse |
|---|---|---|---|
| 1 | Cliente (portal) | Crear una **solicitud de servicio** | Aparece en su lista como solicitada |
| 2 | Operaciones | En **Solicitudes**, **Confirmar y convertir** | Pasa a «Por asignar» en el Resumen |
| 3 | Operaciones | En **Viajes activos**, elegir vehículo, equipo y conductor y pulsar **Asignar** | Estado «Asignado»; si hay conflicto de agenda o un vencimiento, el motivo se explica |
| 4 | Operaciones | Escribir la **hora de llegada** y **Guardar** | El cliente la ve en su portal |
| 5 | Conductor (teléfono) | Abrir la app, **Avanzar** el viaje, reportar una **incidencia** con mensaje para el cliente. Operaciones abre **Incidencias → Por revisar** y pulsa **Publicar para el cliente** | El cliente no ve nada hasta que operaciones publica; luego ve el mensaje |
| 6 | Conductor | **Sin señal**: avanzar otro paso y tomar la foto; luego recuperar la señal | Insignia «Sin conexión», cola de pendientes y sincronización al volver |
| 7 | Conductor | **Evidencia**: foto, nombre de quien recibe, firma | El viaje pasa a «Evidencia enviada» |
| 8 | Operaciones | **Ver foto** y la firma, y **Aprobar evidencia y generar POD** | Se genera el POD en PDF |
| 9 | Cliente | **Documentos autorizados** y **Descargar POD** | El PDF se descarga; la foto aparece como autorizada |
| 10 | Operaciones | **Avanzar** una vez más para cerrar el viaje; mostrar **Historial** y **Actividad** | Quedan los eventos y la auditoría |

Extras si hay tiempo: Ctrl/Cmd + K, importar clientes por CSV, invitar a otro usuario, reporte PDF de cumplimiento o finanzas.

## 4. Límites conocidos

- **PDF como evidencia:** el campo de la app del conductor lo permite, pero queda retenido. En la demostración, solo fotos: sin una foto, la entrega no se puede aprobar.
- **Salud del servicio:** `/api/internal/health` responde 503 porque el antivirus está apagado. No afecta a los usuarios.
- **Velocidad:** la pantalla de Viajes activos es la más pesada; con pocos viajes responde bien. Con muchos viajes de prueba puede tardar unos segundos.
- **Primera sesión del día:** el primer acceso tras un rato sin uso puede tardar más.
- **Cuentas de ejemplo:** la base de pruebas conserva dos empresas demo y ocho cuentas `.local` que comparten una contraseña. No usarlas ni mostrarlas. Lo recomendable es retirarlas antes de invitar a la empresa (`pnpm demo:purge`, con aprobación del dueño y un administrador real ya creado; ver `STAGING_DEPLOYMENT.md`, sección 3).

## 5. Después

- Si la empresa sigue, el siguiente paso es el plan de producción (`PRODUCTION_LAUNCH_PLAN.md`).
- Si no sigue: suspender la empresa desde `/platform/tenants` (cambiar estado). Borrarla del todo es una acción aparte, con confirmación.
