# ADR-086 — Completar el producto sin servicios externos

Fecha: 2026-12-28. Estado: aceptado (sin fusionar). Cuatro migraciones; sin variables, dependencias ni integraciones nuevas.

## Contexto

El 2026-12-27 el dueño pidió terminar de programar todo el proyecto para clientes reales, no solo para demostrarlo. Se
contrastaron los documentos de planificación con el código, no solo `BACKLOG.md`. El 2026-12-28 decidió no conectar
ningún servicio externo por ahora (ni correo real).

## Migraciones

| Migración | Cambio |
|---|---|
| `20261227020000_product_completion` | logotipo en `tenant_branding`, ámbito de `compliance_rules`, estado `ANULADO` de cargo, tabla `legal_documents` (con RLS) |
| `20261227030000_void_charge_status` | los cargos anulados antes (cerrados, en cero, con «Anulado:») pasan a `ANULADO` |
| `20261227040000_roles_incidents_fleet` | roles nuevos, seguimiento de incidencias, capacidad y compatibilidad de flota |

Las tres son aditivas salvo la conversión de cargos. Se aplican en Neon antes de desplegar.

## Decisiones

### Correos y textos legales
- Correos al cliente y al conductor con dos interruptores en Ajustes, **apagados por defecto**. Sin enlaces ni hora estimada.
- El rechazo y el pedido de información incluyen el motivo, que el cliente ya ve en su portal. Cancelar y reprogramar no.
- Los viajes creados o corregidos por operaciones no envían correo. En ruta solo se avisa si cambia el conductor.
- Apagar un interruptor detiene también el reintento de lo que había fallado.
- `/privacidad` y `/terminos` muestran la última versión publicada por el propietario de la plataforma
  (`publishLegalDocumentAction`, pide confirmar identidad). Ninguna versión se edita. No se redactó ningún texto legal.

### Empresa, documentos y contenedores
- Logotipo PNG o JPG, reconstruido a 512 px como máximo; lo ven los miembros y los usuarios del portal, y sale en el PDF del comprobante.
- Reglas de documentos por empresa: lo que falta aparece en Cumplimiento y avisa al asignar; una regla que bloquea afecta
  la recomendación de conductor. Un documento sin verificar no cuenta como vigente. Con el módulo apagado no actúan.
- El límite de documentos del plan también frena las fotos que sube la oficina.
- Coordenadas de paradas desde un enlace de Google Maps o «lat, lng».
- Cargo anulado como estado propio; el motivo sigue en las notas.

### Operación
- Foto en documentos de cumplimiento; cambiarla en uno verificado lo devuelve a «Pendiente».
- «Requiere atención» incluye contenedores por sus límites explícitos de retiro y devolución (no por días libres).
- Solicitudes rechazadas y canceladas, contactos del cliente, campos de contenedor, cantidades y contactos de carga
  peligrosa, días de aviso editables.
- Editar lote o contactos de una carga peligrosa antes del despacho retira la aprobación.
- Incidencias: causa, medidas, fecha límite y resolución. Sin fecha guardada, el plazo sale de la prioridad (4, 24, 72 y
  168 horas), por lo que **las incidencias antiguas abiertas aparecen vencidas**.

### Roles, flota y plataforma
Seis roles nuevos en la única fuente de permisos (ADR-083), con el permiso mínimo. Ninguno administra usuarios ni
accesos y no cambia lo que podía cada rol anterior. Todos leen lo general de la empresa.

| Rol | Además puede |
|---|---|
| Supervisor | lo mismo que el jefe de operaciones |
| Finanzas (exige segundo factor) | finanzas y cargos de contenedor |
| Cumplimiento | documentos, carga peligrosa, registrar incidencias; no aprueba excepciones |
| Mantenimiento | órdenes y flota |
| Servicio al cliente | solicitudes, clientes, mensajes, seguimiento |
| Auditor (exige segundo factor) | solo lectura; sin usuarios, accesos, evidencias ni ubicación |

- La capacidad y la compatibilidad de la flota solo avisan.
- La sugerencia de conductor se acepta asignando al sugerido; cambiar a otro pide motivo.
- El estado de suscripción lo cambia el propietario de la plataforma, confirmando identidad; no corta el acceso.
- País y moneda dejan de pedirse: no tenían efecto (USD y hora de Panamá).
- Sin marca en el plan no se sube ni se edita; lo ya guardado se sigue viendo. Todos los planes del código la incluyen.
- El botón para crear o reiniciar la demostración solo aparece con `APP_ENV=local`, porque crea cuentas con una
  contraseña compartida. Pide confirmar identidad, lo que cambia la decisión del 2026-12-24 (ADR-078) para este caso.

## Fuera

Servicios externos (correo real, antivirus, mapas y GPS, WhatsApp, IA, facturación, CRM, webhooks), textos legales y
operación (dominio, alertas, respaldo diario).

## Límites conocidos

- Cambiar o quitar el logotipo deja el archivo anterior en el almacenamiento.
- El límite de documentos puede excederse en uno con dos subidas simultáneas.
