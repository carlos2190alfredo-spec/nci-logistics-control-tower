# Investigación: estimación de ruta y ubicación con el celular (consultado el 2026-12-06)

Apoya a `docs/decisions/ADR-057-routes-and-live-location.md`. Marcas: **[V]** leído en la página oficial; **[E]** solo visto en un extracto de búsqueda o fuente de terceros; **[NV]** no verificado. Los precios cambian: confirmarlos antes de contratar.

## 1. Google Maps Platform
Precios por 1 000, con uso gratis mensual por producto **[V]** ([precios](https://developers.google.com/maps/billing-and-pricing/pricing), 2026-11-19; [categorías](https://developers.google.com/maps/billing-and-pricing/sku-details/routes)):

| Producto | Gratis al mes | Hasta 100 000 |
|---|---|---|
| Rutas Essentials (sin tráfico) | 10 000 | US$5 |
| Rutas Pro (con tráfico) | 5 000 | US$10 |
| Rutas Enterprise (peajes, camión) | 1 000 | US$15 |
| Geocodificación | 10 000 | US$5 |
| Mapa web interactivo | 10 000 | US$7 |

- Límite 3 000 consultas por minuto, hasta 25 paradas intermedias **[V]** ([uso](https://developers.google.com/maps/documentation/routes/usage-and-billing)).
- Exige facturación habilitada y clave. Los presupuestos solo avisan; la cuota sí corta ([control de costos](https://developers.google.com/maps/billing-and-pricing/manage-costs), 2026-12-01) **[V]**.
- Términos ([ToS](https://cloud.google.com/maps-platform/terms), 2026-08-26; [específicos](https://cloud.google.com/maps-platform/terms/maps-service-terms), 2026-11-24) **[V]**: no guardar salvo permiso expreso (las coordenadas de rutas, 30 días; no hallé permiso para distancia o duración); no usar los resultados con mapas que no sean de Google; atribución obligatoria; declarar el uso en términos y privacidad propios; no revender el servicio; restricción sobre dispositivos integrados en vehículos (si el celular del conductor cuenta: **[NV]**).
- Camión: [existe](https://developers.google.com/maps/documentation/routes/lvr) pero solo para clientes seleccionados en EE. UU. contiguo y Japón. **Panamá no** **[V]**.
- Panamá: hay indicaciones en auto, geocodificación y capa de tráfico ([cobertura](https://developers.google.com/maps/coverage)) **[V]**; ETA con tráfico por API **[NV]**.
- La hora de salida en el pasado solo se admite en transporte público ([referencia](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes)) **[V]**.
- [Enlaces de Maps](https://developers.google.com/maps/documentation/urls/get-started) (2026-12-02): sin clave ni facturación; sin modo camión **[V]**.

## 2. Waze
- [Enlaces](https://developers.google.com/waze/deeplinks): abren la app con destino (`ll` o `q`, `navigate=yes`); tipos de vehículo: particular, taxi, moto **[V]**.
- [Transport SDK](https://developers.google.com/waze/intro-transport): soporte terminado el 2026-11-01, sin registros nuevos **[V]**.
- [Waze for Cities](https://support.google.com/waze/partners/answer/10453062): gobiernos y operadores viales **[V]**.
- No encontré API pública de ruta o ETA.
- [Términos](https://support.google.com/waze/answer/12373727) (2026-07-08) **[V]**: licencia para uso personal y no comercial; prohíben el acceso automatizado y la integración sin permiso escrito. La página de enlaces invita a abrir Waze desde otras apps, pero no menciona esos términos: **pregunta para el abogado**.

## 3. Alternativas
| Opción | Camión | Gratis | Observaciones |
|---|---|---|---|
| openrouteservice | Sí (`driving-hgv`) | 2 000 al día, 40 por minuto **[E]** | [Términos](https://account.heigit.org/info/tos) **[V]**: atribución, resultados CC BY-SA 4.0, **prohíbe enviar datos personales**, sin garantía. Sin tráfico en vivo. Una cuota para todas las empresas |
| TomTom | Sí | 20 000 al mes sin tarjeta **[V]** ([precios](https://docs.tomtom.com/pricing)) | [Cobertura](https://docs.tomtom.com/routing-api/documentation/tomtom-maps/v1/product-information/market-coverage): Panamá calcula rutas, **sin marca de tráfico en tiempo real** **[V]**; términos **[NV]** |
| HERE | Sí **[V]** | 5 000 camión al mes **[E, antiguo]** | Guardado máximo 30 días **[E]** |
| GraphHopper | Solo de pago | Gratis no comercial **[V]** | Desde €69 al mes ([precios](https://www.graphhopper.com/pricing/)) |
| Mapbox | No | 100 000 al mes **[V]** | [Términos](https://www.mapbox.com/legal/tos): licencia aparte para usos en vehículos |
| Valhalla propio | Sí **[V]** | Costo del servidor | Extracto de Panamá 35 MB ([Geofabrik](http://download.geofabrik.de/central-america/index.html)); recursos reales **[NV]** |
| OSRM público | No verificado | Sin garantía | [No apto](https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy) para un servicio de pago |

Calidad de las restricciones de camión en los datos de Panamá: **[NV]**. Probar con rutas reales antes de decidir.

Mapa incrustado (solo si se necesita más adelante): [OpenFreeMap](https://openfreemap.org/) gratis y comercial sin garantía; [teselas de OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) sin garantía. No sirven para pintar resultados de Google.

## 4. Ubicación en el celular
**Web instalada (PWA)**
- La [especificación](https://www.w3.org/TR/geolocation/) (2026-11-18) entrega posiciones solo a documentos visibles; no hay acceso desde *service workers* **[V]**.
- Chrome puede [congelar páginas ocultas](https://developer.chrome.com/docs/web-platform/page-lifecycle-api) **[V]**; Safari suspende pestañas en segundo plano ([WebKit](https://webkit.org/blog/8970/how-web-content-can-affect-power-usage/)) **[V]**.
- Sincronización en segundo plano: Chrome Android sí, iPhone no ([caniuse](https://caniuse.com/background-sync)); y no permite leer ubicación.
- Mantener la pantalla encendida ([Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)): se libera al ocultar la app; en iPhone instalada desde iOS 18.4 **[V]**.
- Comportamiento exacto con pantalla bloqueada en cada teléfono: **[NV]**, probar en equipos reales.

**App nativa o envoltorio**
- `@capacitor/geolocation` [no cubre segundo plano](https://capacitorjs.com/docs/apis/geolocation); [`@capacitor-community/background-geolocation`](https://github.com/capacitor-community/background-geolocation) (MIT, versión 1.3.2 del 2026-11-24) sí, con aviso permanente en Android **[V]**.
- [Transistorsoft](https://docs.transistorsoft.com/purchase/?platform=capacitor): licencia única desde US$399 **[V]**.
- Android: [servicio en primer plano de tipo ubicación](https://developer.android.com/develop/background-work/services/fgs/service-types) y [declaración en Google Play](https://support.google.com/googleplay/android-developer/answer/9799150) **[V]**. Algunos fabricantes cierran apps en segundo plano ([dontkillmyapp](https://dontkillmyapp.com/), comunidad) **[E]**.
- iPhone: [modo de ubicación en segundo plano](https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background), indicador visible y [revisión de la tienda](https://developer.apple.com/app-store/review/guidelines/) **[V]**.
- Costos: [Apple US$99 al año](https://developer.apple.com/programs/whats-included/); [Google Play US$25 una vez](https://support.google.com/googleplay/android-developer/answer/6112435); cuentas personales nuevas necesitan [12 probadores durante 14 días](https://support.google.com/googleplay/android-developer/answer/14151465) **[V]**.

**Sin desarrollar app**
- [Traccar Client](https://www.traccar.org/client/) (Android y iPhone, Apache 2.0): servidor configurable y cola sin conexión **[V]**. El [protocolo documentado](https://www.traccar.org/osmand/) identifica por un `id` sin contraseña: usar un valor secreto, largo y revocable. Formato que envía la versión actual: **[NV]**, probar.
- [OwnTracks](https://owntracks.org/booklet/tech/http/): envío JSON con usuario y contraseña **[V]**.
- WhatsApp Business: el [aviso de ubicación](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/location) trae una posición suelta; la ubicación en vivo no está soportada **[V]**.

**Google Navigation Connect** ([resumen](https://developers.google.com/maps/documentation/navigation/connect/overview), sin fecha) **[V]**
- El conductor navega en Waze o Google Maps y el servidor recibe posición, ETA y distancia restante.
- Solo apps móviles Android/iOS (no web). Vista previa sin cobro; precio anunciado al salir: Pro 5 000 viajes gratis y US$5 por 1 000; Enterprise 1 000 gratis y US$25 por 1 000.
- Requiere proyecto de Google Cloud con facturación, revisión de la app y consentimiento del conductor renovado cada 12 meses. Panamá y camión: **[NV]**.

**Batería y datos:** Android y Apple recomiendan la menor precisión e intervalos largos posibles ([Android](https://developer.android.com/develop/sensors-and-location/location/battery)); no hallé cifras oficiales de consumo.

## 5. Ley 81 de Panamá (no es asesoría legal)
Fuentes: [Ley 81 de 2019](https://www.contraloria.gob.pa/wp-content/uploads/2026/05/Ley-81-de-26-de-marzo-de-2019.pdf), [Decreto Ejecutivo 285 de 2021](http://gacetas.procuraduria-admon.gob.pa/29296-A_56425.pdf), [Resolución ANTAI-DG-003-2026](https://antai.gob.pa/wp-content/uploads/2026/08/Gaceta-No.-30541-A-clausulas-modelo.pdf). Texto extraído automáticamente: cotejar las citas.

- La ubicación es dato personal (Ley art. 4); no figura en la lista de datos sensibles, que es enunciativa: preguntar si el riesgo de robo la convierte en sensible.
- Bases posibles: consentimiento, contrato, obligación legal o interés legítimo (Ley arts. 6 y 8; Decreto art. 17).
- Consentimiento previo, informado, trazable y fácil de retirar (Ley arts. 6 y 27; Decreto arts. 18–19).
- Finalidad, proporcionalidad y mínimo necesario; borrar cuando se cumple la finalidad (Decreto arts. 7–8).
- Información al recoger (Decreto arts. 14–16); derechos con respuesta en 10 días hábiles (información) y 5 (rectificación) (Ley arts. 16–17).
- Brechas: avisar en 72 horas (Decreto arts. 37–38). Responsable y custodio con contrato (Decreto arts. 47–49).
- Transferencia al exterior (Ley arts. 5, 25 y 33; Decreto arts. 51–53).
- Sanciones de B/.1 000 a B/.10 000 y otras (Ley arts. 36–43).
- No encontré guía de ANTAI específica sobre geolocalización laboral ni reformas aprobadas.
