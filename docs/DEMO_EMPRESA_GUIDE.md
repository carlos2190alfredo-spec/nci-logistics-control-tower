# Guía de la demostración con una empresa

Fecha: 2026-12-11; ajustada el 2026-12-26 tras un ensayo completo en local. Para mostrar el sistema a **una** empresa, sobre el despliegue de pruebas que ya existe (sin costo nuevo, ver `PRODUCTION_LAUNCH_PLAN.md`, sección 0).

Los pasos se ensayaron el 2026-12-26 **en local** (build de producción de `main`, con cada rol, en escritorio y teléfono; incluye los cambios de ADR-081 a ADR-084). No se probaron la importación por CSV ni un teléfono con cámara real. En la nube no se han ensayado con sesión: lo marcado como **ensayar antes** depende de la nube.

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

1. **Crear la empresa** en `/platform/tenants/new`: nombre, slug, plan **Professional** (el formulario viene en Starter: cambiarlo; cubre 40 usuarios y 50 vehículos) y el correo del propietario. **No marcar «Marcar como empresa de demostración»**: esa casilla activa un mapa de ejemplo.
2. El propietario recibe un correo con un enlace para poner su contraseña; abre también el enlace para **verificar su correo**, entra y activa su MFA (aplicación de autenticación), **guarda los 10 códigos de recuperación** y pulsa **Continuar a seguridad**. **Ensayar antes:** que los correos lleguen; en la nube no hay constancia de un envío real probado.
3. Como propietario, en `/t/<slug>/admin/invitations` invitar a un **gerente de operaciones**, un **despachador** y un **conductor** (cada uno recibe un enlace de un solo uso).
4. **Antes de la demostración, crear el acceso de cliente:** en **Clientes**, crear al menos un cliente, abrirlo y, en **Acceso al portal → Dar acceso a una persona**, invitarla; esa persona pone su contraseña y conviene comprobar que entra. El portal solo se ve con esa cuenta de cliente: la entrada «Portal cliente» del menú del equipo lleva de vuelta al Resumen. Conviene tenerla abierta en otro navegador o en una ventana privada.
5. En **Flota**, agregar 2 o 3 vehículos y 1 equipo; en **Conductores**, crear al conductor y usar **Guardar vínculo** para unirlo a su cuenta; en **Lugares**, 3 o 4 direcciones. También se pueden importar por CSV.
6. Dejar apagados los módulos opcionales nuevos. Si se quiere mostrar **Rentabilidad**, **Mantenimiento** o **Cumplimiento**, encenderlos en Configuración y cargar antes algún dato, o saldrán vacíos. Rentabilidad solo la ven el propietario y el administrador. Con Cumplimiento apagado, los viajes no muestran su semáforo salvo que algo bloquee el despacho o esté vencido o por vencer.
7. Ensayo completo con las cuentas de la propia empresa, un día antes (sección 3 entera).

## 3. Guion de 20 minutos

| # | Quién | Qué se hace | Qué debe verse |
|---|---|---|---|
| 1 | Cliente (portal) | Crear una **solicitud de servicio** con contacto e instrucciones del sitio | Aparece en su lista como solicitada |
| 2 | Operaciones | En **Solicitudes**, **Confirmar y convertir** | Pasa a «Por asignar» en el Resumen |
| 3 | Operaciones | En **Viajes activos**, elegir vehículo, equipo y conductor y pulsar **Asignar** (las listas muestran el código junto al nombre, tipo y placa) | Estado «Asignado»; si hay conflicto de agenda o un vencimiento, el motivo se explica |
| 4 | Operaciones | Abrir **Indicar hora de llegada**, escribirla y pulsar **Guardar hora de llegada** | El cliente la ve en su portal |
| 5 | Conductor (teléfono) | Abrir la app, mostrar **Contacto e instrucciones del sitio**, elegir la **Siguiente acción** y pulsar **Confirmar acción**, reportar una **incidencia** con mensaje para el cliente. Operaciones abre **Incidencias → Por revisar** y pulsa **Publicar para el cliente** | El cliente no ve nada hasta que operaciones publica; luego ve el mensaje |
| 6 | Conductor | **Con señal**, confirmar acciones hasta **Entrega en curso** (unas seis; en «En origen» elegir **Cargando**, no «Espera en origen»). Después, **sin señal**: confirmar **Entregado** y tomar la foto; luego recuperar la señal | Insignia «Sin conexión», cola de pendientes y sincronización al volver |
| 7 | Conductor | **Evidencia**: nombre de quien recibe, **Capturar foto** (una o varias; esperar a que diga «Listo»), firma y **Registrar evidencia y firma**. Si no se usa la cámara, adjuntar una foto en «Fotografía o documento de evidencia» | El viaje pasa a «Evidencia enviada» y el formulario desaparece |
| 8 | Operaciones | **Ver foto** y la firma, y **Aprobar evidencia y generar POD** | Se genera el POD en PDF |
| 9 | Cliente | **Documentos autorizados** y **Descargar POD** | El PDF se descarga; la foto aparece como autorizada |
| 10 | Operaciones (gerente o propietario; el administrador no cierra) | **Avanzar** una vez más para cerrar el viaje; mostrar **Historial** y **Actividad** | Quedan los eventos y la auditoría |

Extras si hay tiempo: Ctrl/Cmd + K, importar clientes por CSV, invitar a otro usuario, reporte PDF de cumplimiento o finanzas.

## 4. Límites conocidos

- **Foto de entrega:** sin ninguna foto ni archivo no se entrega. Sin señal la foto queda guardada en el teléfono, pero la evidencia no se puede enviar hasta recuperar la conexión y que la foto diga «Listo».
- **Contacto e instrucciones del sitio:** se ven con conexión; la vista sin señal del conductor no los guarda.
- **Foto y firma:** el formulario de evidencia aparece a partir de «Entrega en curso». Hay que llegar a ese paso con señal; sin ella no aparece.
- **«WhatsApp simulado»:** Actividad y Resumen pueden mostrar este texto. Es un registro de ejemplo; no se envía ningún mensaje.
- **PDF como evidencia:** el campo de la app del conductor lo permite, pero queda retenido. En la demostración, solo fotos: sin una foto, la entrega no se puede aprobar.
- **Salud del servicio:** `/api/internal/health` responde 503 porque el antivirus está apagado. No afecta a los usuarios.
- **Velocidad:** la pantalla de Viajes activos es la más pesada; con pocos viajes responde bien. Con muchos viajes de prueba puede tardar unos segundos.
- **Primera sesión del día:** el primer acceso tras un rato sin uso puede tardar más.
- **Cuentas de ejemplo:** la base de pruebas conserva dos empresas demo y ocho cuentas `.local` que comparten una contraseña. No usarlas ni mostrarlas. Lo recomendable es retirarlas antes de invitar a la empresa (`pnpm demo:purge`, con aprobación del dueño y un administrador real ya creado; ver `STAGING_DEPLOYMENT.md`, sección 3).

## 5. Después

- Si la empresa sigue, el siguiente paso es el plan de producción (`PRODUCTION_LAUNCH_PLAN.md`).
- Si no sigue: abrir la empresa en `/platform/tenants` y pulsar **Suspender empresa** (se puede **Reactivar** después). Borrarla del todo es una acción aparte, con confirmación.
