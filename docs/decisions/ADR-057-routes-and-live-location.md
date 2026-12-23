# ADR-057 — Estimación de ruta y ubicación de la carga con el celular del conductor

Fecha: 2026-12-06 · Estado: **BORRADOR** (pendiente de las decisiones del dueño) · Fuentes y precios: `docs/ROUTES_AND_LIVE_LOCATION_RESEARCH.md`.
Solo la sección «Fase 0» está implementada (rama `fase4/rutas-ubicacion`, módulo **apagado**). Nada más se ha construido ni activado: sin cuentas, sin claves, sin costos.

> **2026-12-23:** la parte «ubicación en vivo» se construyó (apagada y bloqueada) en ADR-073. Lo relativo a rutas y ETA sigue en borrador.

## Pedido
«Conectar con Google Maps o Waze para la estimación de ruta» y «usar la ubicación del celular del conductor para ver en tiempo real la carga (si no hay conexión con el GPS del vehículo)».

## Cómo está hoy (leído en el código, 2026-12-06)
- La **hora estimada de llegada** que ven la empresa y el cliente (portal y enlace público) es **hora de recogida + 4 horas** (`DEFAULT_TRIP_ETA_OFFSET_MS`). La app no la vuelve a calcular.
- El **mapa** del centro de control y del portal es un dibujo de demostración («GPS Demo») con puntos fijos.
- Hay un botón «Calcular estimación» y proveedores `disabled | simulated | google` (ADR-026), pero **solo aparece si el viaje tiene paradas con coordenadas**, y la app no ofrece ninguna pantalla para crearlas.
- La posición del conductor es una lectura puntual por cambio de estado (ADR-044), no seguimiento.

## Hechos que condicionan la decisión
1. **Waze no vende estimaciones.** No encontré un API público de ruta o ETA; su Transport SDK terminó el 2026-11-01. Lo disponible es un enlace que abre la app. Waze no tiene perfil de camión y sus términos hablan de uso personal y no comercial.
2. **Google en Panamá no calcula rutas de camión** (esa función solo cubre EE. UU. y Japón). Sus términos no dan permiso para guardar distancia ni duración, y sus resultados no pueden pintarse en un mapa que no sea de Google.
3. **Una web instalada (PWA) no puede seguir al conductor en segundo plano.** El estándar solo entrega ubicación a una pantalla visible y los *service workers* no tienen acceso. Si el conductor abre Waze o apaga la pantalla, se corta.

## Decisión propuesta

### Ruta y ETA
- **Navegar:** enlaces a Google Maps y Waze (Fase 0). Gratis, sin cuenta ni clave.
- **Calcular:** empezar con **openrouteservice, perfil camión** (gratis dentro de su cuota, resultados guardables con atribución, sin tráfico en vivo, prohíbe enviarle datos personales: solo se le mandan lugares de negocio, nunca la posición del conductor).
- **Corregir con la historia propia:** cuando haya viajes suficientes, mostrar la duración mediana real del mismo origen y destino (ya se guardan las horas de «en ruta» y «entregado»). Es una regla, sin IA y sin costo.
- **Google Routes** queda como segunda opción, solo si se necesita tráfico en vivo y se aceptan tarjeta de cobro, restricciones de guardado y mapa de Google.

### Ubicación en vivo
- Construir **una sola parte de servidor** que no dependa del programa que envía: módulo `live_position` (apagado), consentimiento propio y distinto del de ADR-044, recepción de puntos solo con **viaje activo**, última posición y recorrido, borrado automático y pantalla para operaciones.
- **Piloto** con una app gratuita ya hecha (Traccar Client, Android y iPhone) y 2–3 conductores, para medir batería, datos, cortes y aceptación antes de gastar en una app propia.
- Si el piloto convence: **app Android propia** (envoltorio Capacitor sobre la web actual) con servicio en primer plano y aviso permanente. iPhone después, solo si hay conductores que lo usen.
- Evaluar entonces **Google Navigation Connect** (el conductor navega en Waze o Google Maps y el servidor recibe posición y ETA). Está en vista previa, exige app nativa y su disponibilidad en Panamá no está confirmada.

### Alternativas descartadas
| Alternativa | Por qué no |
|---|---|
| Seguimiento continuo desde la PWA | Se corta al bloquear la pantalla o cambiar de app; prometería «tiempo real» sin serlo |
| Waze como proveedor de ETA | No existe un API disponible; usar accesos no oficiales viola sus términos |
| App nativa desde cero (Kotlin + Swift) | Dos bases de código para un envío de coordenadas |
| WhatsApp «ubicación en tiempo real» | La plataforma de negocios solo recibe ubicaciones sueltas |
| TomTom como primera opción | Su página de cobertura no marca tráfico en tiempo real para Panamá |
| Mapbox | Sin perfil de camión y exige licencia aparte para usos en vehículos |
| Servidor propio de rutas (Valhalla) | Operación y costo sin necesidad medida todavía |

## Diseño de la ubicación en vivo (propuesta, sin construir)
- **Quién envía:** el conductor asignado, con consentimiento vigente y módulo encendido. La app externa usa un **token opaco por conductor, guardado solo como hash y revocable** (mismo patrón que ADR-043). La empresa, el viaje y el conductor salen del token o de la sesión en el servidor, **nunca** de lo que mande el teléfono.
- **Cuándo se guarda:** solo entre «en camino / en ruta» y «entregado». Fuera de eso el servidor descarta el punto sin guardarlo. El conductor ve si está compartiendo y puede detenerlo; al terminar el viaje debe apagarse el envío (la app externa no lo hace sola).
- **Frecuencia:** un punto cada 60 s o cada 200 m (a ajustar en el piloto).
- **Sin señal:** el teléfono acumula y envía después; la pantalla muestra «última posición hace N min», nunca una posición inventada.
- **Tiempo casi real:** la pantalla de operaciones consulta cada 30–60 s. Sin websockets ni servicios nuevos.
- **Quién la ve:** propietario, administrador y gerente de operaciones; el despachador solo la posición actual de viajes activos (a confirmar). Los clientes finales **no** en la primera versión. El personal de NCI no.
- **Retención propuesta:** última posición se borra al entregar; recorrido, 7 días después de cerrar el viaje.
- **Mapa:** al principio sin mapa incrustado (coordenadas, hora y un enlace para verlas en Google Maps). Así no hay costo de mapas ni cambios en la política de seguridad del navegador.
- **Aislamiento:** `tenantId` en cada fila, RLS en la migración, pruebas entre empresas como en ADR-043/044.

## Privacidad (Ley 81 de 2019 y Decreto 285 de 2021) — requiere abogado
No es asesoría legal. Antes de usarlo con conductores reales:
1. Definir la base legal por tipo de conductor (empleado, independiente, chofer de un subcontratista) y si el consentimiento de un empleado se considera libre.
2. Aviso completo antes de recoger (responsable, finalidad, plazo, destinatarios, derechos, envío al exterior) y retiro tan fácil como aceptar.
3. Los datos se alojan en EE. UU.: revisar la transferencia internacional (cláusulas modelo, Resolución ANTAI-DG-003-2026). **Esto aplica también a lo ya construido en ADR-044.**
4. Contrato entre la empresa de transporte (responsable) y NCI (custodio), con los subcustodios.
5. Plazos de respuesta a derechos y aviso de brechas en 72 horas.
6. ¿Se puede exigir el teléfono personal y quién paga datos y batería?

## Plan por fases y costos
Precios consultados el 2026-12-06. No incluyen honorarios legales ni horas de desarrollo.

| Fase | Contenido | Pago único | Mensual |
|---|---|---|---|
| 0 | Botones Google Maps / Waze (hecho, apagado) | 0 | 0 |
| 1 | Coordenadas en los lugares, paradas automáticas y ETA honesta (quitar el «+4 h» y el mapa demo) | 0 | 0 |
| 2 | openrouteservice camión + corrección por historia propia (requiere crear una cuenta gratuita) | 0 | 0 dentro de la cuota |
| 2 alt. | Google Routes con tráfico | 0 | 0 hasta 5 000 cálculos; luego US$10 por 1 000 |
| 3 | Servidor de ubicación en vivo + piloto con Traccar Client | 0 | 0 adicional esperado (plan de Vercel sin verificar) |
| 4 | App Android propia (iPhone opcional) | US$25 Google Play; US$99 al año Apple; US$399 si se necesita el componente comercial de ubicación | 0 |

Escenarios de Google con tráfico (cálculo, no cotización; la cuota gratis es **una sola para todas las empresas** de la cuenta):

| Viajes al mes | 1 cálculo por viaje | 9 cálculos por viaje (ETA que se actualiza) |
|---|---|---|
| 200 | US$0 | US$0 |
| 1 500 | US$0 | US$85 |
| 8 000 | US$30 | US$670 |

Datos móviles del conductor (supuesto: 1 envío por minuto, 10 h al día, 22 días, 2 KB cada uno): unos 26 MB al mes. Batería: no encontré cifras oficiales; se mide en el piloto.

## Fase 0 implementada (módulo `navigation_links`, apagado por defecto)
- Botones «Google Maps» y «Waze» para la recogida y la entrega en la app del conductor. Si el texto del viaje coincide con un lugar del catálogo **de esa empresa**, usa sus coordenadas o su dirección.
- Son enlaces: el servidor no llama a nadie y no hay clave. Al tocarlos, el lugar sale hacia Google o Waze. `rel="noreferrer"`.
- Aviso en pantalla sobre restricciones de camión. Sin migración.
- Antes de encenderlo en una empresa real: confirmar con abogado el uso de Waze en trabajo remunerado (sus términos). Si no se quiere ese riesgo, dejar solo Google Maps.
- No probado en un teléfono físico (que el enlace abra la app instalada).

## Antes de activar el proveedor `google` que ya existe
No activarlo tal como está:
1. Guarda distancia, duración y trazado sin plazo; los términos no lo permiten.
2. Envía la hora programada como hora de salida; Google rechaza horas pasadas al ir en auto.
3. No guarda el tramo hasta el destino final (tampoco el simulado).
4. Pide tráfico por defecto (categoría Pro) y no hay tope de gasto por empresa. En Google Cloud, solo la **cuota** corta el gasto; los presupuestos solo avisan.

`WazeFutureProvider` y su mensaje mencionan un SDK que ya no existe: retirarlo en la fase 2.

## Decisiones que debe tomar el dueño
1. ¿Se fusiona la Fase 0 (apagada; publicada en un PR el 2026-12-06)? ¿Con Waze o solo Google Maps?
2. ¿Se corrige ya la hora «+4 h» y el mapa demo que ven los clientes? (recomendado)
3. ¿Ruta con openrouteservice (gratis, camión, sin tráfico) o Google (tráfico, tarjeta)? ¿Autoriza crear la cuenta?
4. ¿Se hace el piloto de ubicación en vivo? ¿Qué teléfonos usan los conductores y de quién son?
5. ¿El despachador ve la posición en vivo? ¿El cliente final, más adelante? ¿7 días de recorrido bastan?
6. ¿Quién revisa el texto de consentimiento y la transferencia a EE. UU.?

## Condiciones para revisar esta decisión
Un cliente exige tráfico en vivo o ETA contractual; los conductores rechazan instalar una app; Navigation Connect pasa a disponibilidad general con cobertura confirmada en Panamá; las flotas empiezan a tener GPS propio (entonces el conector GPS de ADR-023 va primero).
