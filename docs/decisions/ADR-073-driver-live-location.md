# ADR-073 — Ubicación en vivo del conductor

Fecha: 2026-12-23 · Estado: **Aceptado para construir; apagado y bloqueado** (no se puede encender sin revisión legal).
Construye la parte «ubicación en vivo» de ADR-057. No toca ADR-044 (lectura puntual por cambio de estado) ni ADR-043 (enlace público).

## Pedido
Ver dónde va la carga usando el celular del conductor, sin servicios de pago ni claves, con consentimiento explícito y revocable, solo durante un viaje activo, con caducidad, visible para operaciones de la empresa y no para el cliente.

## Decisión
- **Módulo `live_position`**, apagado por defecto y distinto de «ubicación al cambiar estado» (`driver_location`).
- **Bloqueo legal:** la variable del despliegue `LIVE_LOCATION_LEGAL_REVIEW` debe valer la versión del texto (`2026-12-live-v1`). Sin ella el módulo no aparece, no se puede activar desde Configuración y la recepción descarta todo, aunque la fila de la base diga encendido. Si cambia el texto, sube la versión y hace falta otra revisión y otro consentimiento. El texto es un **BORRADOR sin revisar por un abogado**.
- **Consentimiento propio** por conductor y empresa. Retirarlo siempre se puede, aun con el módulo apagado: borra sus posiciones en esa empresa y anula el código de su teléfono.
- **Pausa guardada en el servidor:** vale para la pantalla y para Traccar Client. Lo capturado durante la pausa no entra aunque llegue atrasado.
- **Un solo receptor** (`recordLivePoint`) para los dos emisores. La empresa y el conductor salen de la sesión o del código del teléfono; el viaje lo decide el servidor. Se descarta lo capturado antes del consentimiento, antes de que empezara o se asignara el viaje, a menos de 30 s de otro punto, con más de 1 día de atraso o con el reloj adelantado.
- **Viaje activo:** de «En camino a la recogida» a «Entregando». Una **entrega fallida detiene** el envío.
- **Emisores:**
  1. La pantalla del conductor, mientras está abierta y visible (un punto por minuto o cada 200 m; pide mantener la pantalla encendida).
  2. **Traccar Client** (app gratuita) con la pantalla bloqueada, enviando a `POST /api/live-location/device`. El código es opaco, se muestra una vez, se guarda solo su huella y se anula al retirar el consentimiento, cerrar sesión, cerrar todas las sesiones, cambiar la contraseña por el enlace o reclamar la cuenta. No se acepta por la URL. Un punto descartado responde 200 (Traccar reintenta para siempre cualquier otra respuesta y bloquearía su cola).
- **Quién lo ve:** propietario, administrador y gerente de operaciones (permiso `tenant.livePosition.view`), en `/t/<empresa>/live`: última posición, su antigüedad, los últimos 20 puntos y un enlace a OpenStreetMap. **El despachador no** (decisión pendiente). Los clientes nunca.
- **Caducidad:** la pantalla no muestra nada de más de 7 días y la purga diaria borra a partir de los 6, para que ningún punto llegue a cumplir 7. Las copias de seguridad siguen su propio plazo.
- **Datos:** latitud y longitud con 5 decimales, precisión y hora. Ni velocidad ni rumbo.

## Diferencia con ADR-057
ADR-057 descartaba el «seguimiento continuo desde la PWA» porque se corta al bloquear la pantalla. Se añade igualmente el envío desde la pantalla abierta, **sin prometer tiempo real**: la tarjeta lo dice y operaciones ve la antigüedad de cada dato. Sirve sin instalar nada; para seguimiento con la pantalla bloqueada sigue siendo necesario Traccar Client.

## Consecuencias y límites
- **Orden de despliegue:** la migración `20261223045502_live_location` (solo tablas nuevas) se aplica **antes** de fusionar. La app del conductor consulta esas tablas aunque el módulo esté apagado y fallaría sin ellas.
- **Traccar Client no se ha probado en un teléfono.** El formato del envío se tomó de su código público; los nombres de sus ajustes pueden variar por versión. Se recomienda distancia 0, intervalo 60 y «Stop detection» apagado.
- Traccar no sabe cuándo termina el viaje: sigue enviando hasta que se apaga, y el servidor descarta.
- Un viaje que se quede abierto por descuido sigue admitiendo puntos mientras el conductor comparta. No se puso un tope de horas.
- Si el conductor cierra sesión, debe crear y copiar otro código en Traccar.
- El navegador del conductor no está probado en un teléfono real (batería, bloqueo de pantalla).
- `/t/<empresa>/live` no tiene mapa incrustado: sin costo y sin cambiar la política de seguridad del navegador.

## Decisiones del dueño (con propuesta)
| # | Pregunta | Propuesta |
|---|---|---|
| 1 | ¿Se prueba Traccar Client con 2–3 teléfonos antes de ofrecerlo? ¿De quién son los teléfonos? | Sí, piloto de una semana; medir batería, datos y cortes |
| 2 | ¿El despachador ve la posición en vivo? | Solo la última posición de viajes activos, después del piloto |
| 3 | ¿Bastan 7 días de recorrido? ¿Se corta un viaje olvidado? | 7 días; añadir un tope de 72 h sin cambio de estado si el piloto muestra viajes olvidados |
| 4 | ¿Quién revisa el texto de consentimiento y la transferencia de datos fuera de Panamá (Ley 81)? | Un abogado antes de poner `LIVE_LOCATION_LEGAL_REVIEW`; hasta entonces queda bloqueado |
| 5 | ¿Se aplica la migración y se fusiona apagado? | Sí: respaldar, migrar y fusionar; sin la variable nadie puede encenderlo |

## Verificación
Ver `docs/VERIFICATION_LATEST.md` (unitarias, `tests/db/live-location.db.test.ts`, `tests/e2e/live-location.spec.ts`).

## Despliegue en Neon

En Neon (ADR-075) esta migración se aplica con el rol `nci_app` por la conexión directa (sin `-pooler`). Las tablas nuevas activan RLS sin políticas: solo su dueño las usa. Si las crea el usuario propietario de Neon, `nci_app` no tendrá permisos sobre ellas (`scripts/neon/rol.sql` no concede privilegios por defecto). No probado contra Neon.
