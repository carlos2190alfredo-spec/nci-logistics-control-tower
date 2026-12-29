# ADR-092 — Flota, mantenimiento, fotos y avisos

Fecha: 2026-12-29. Estado: aceptado (en rama, sin fusionar). Sin migración (usa la de ADR-087), sin variables, dependencias ni servicios nuevos.

## Contexto

El mantenimiento guardaba costo, proveedor y próximo servicio sin mostrarlos; un vehículo o equipo no tenía ficha; los contenedores y las cargas peligrosas no admitían fotos; nadie recibía avisos dentro de la aplicación ni recordatorios de vencimientos; y una tarea diaria que fallaba no avisaba a nadie.

## Decisión

### Mantenimiento y ficha

- Completar una orden permite fijar el próximo servicio (fecha, km). Anotar el costo después, o cambiar uno ya anotado, pide motivo y queda auditado; cambiar el de una orden completada pide además confirmar identidad (ADR-078).
- La ficha de vehículo y equipo muestra documentos, órdenes y viajes, cada bloque según el permiso y el módulo de su pantalla. El equipo tiene placa, única dentro de la empresa.

### Fotos

- Van por el circuito de ADR-054: solo imágenes, contenido comprobado, cuarentena y reconstrucción. No se crea `Document`: el portal del cliente no las alcanza y no cuentan para el límite de documentos del plan.
- La tabla de archivos no tiene columna de clase: la clase va delante del nombre (`eir__`, `albaran__`, `hds__`, `foto__`).
- Máximo 12 por contenedor o carga, contadas con la fila bloqueada. No se borran desde la aplicación.
- Sube quien gestiona el registro; ve quien puede verlo, con enlace temporal de 60 segundos y constancia en la actividad.

### Avisos dentro de la aplicación

- Cada persona ve solo los suyos de la empresa de la ruta. El enlace solo se sigue si es una pantalla de esa empresa.
- Oficina: los avisos que ya salían a «operaciones» llegan además a la bandeja de quien puede atenderlos. El destino y los destinatarios se deciden por el comienzo del asunto (`event-notices.ts`); un asunto nuevo llega a quien asigna viajes.
- Conductor y portal: los mismos hechos que se les envían por correo, sin depender del interruptor del correo.
- Los tres respetan la función de plan «Avisos». La campana consulta `/api/t/<empresa>/notices/unread` al cambiar de pantalla; no hay sondeo ni notificaciones del sistema.

### Recordatorios de vencimientos

- Apagados; los enciende el propietario o el administrador en Configuración.
- Documentos en cada uno de sus plazos y al vencer; servicios por vencer y vencidos; contenedores desde 3 días antes y al pasar el límite.
- Un correo por persona y corrida, con lo que su rol puede resolver. Se reserva en `expiry_reminders` antes de enviar: como mucho una vez. Un envío fallido lo reintenta la tarea de correos, y no se reintenta si la empresa lo apagó.

### Alertas

- El mantenimiento diario levanta una alerta si alguna tarea falla y la cierra cuando vuelve a salir bien.
- El equipo de la plataforma las reconoce y las cierra. Una reconocida que se repite sigue reconocida y no vuelve a enviar correo.
- «Estado del sistema» dice cómo salió la última corrida y si está atrasada.

## Consecuencias

- Si el mantenimiento deja de ejecutarse no hay quien levante la alerta: se ve como «Atrasado» en Estado del sistema.
- Los avisos no se purgan todavía; conviene una retención cuando crezcan.
- La importación de equipos por CSV no trae la placa.
