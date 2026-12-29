# CURRENT STATE

Fecha: 2026-12-29

> **En PR sin fusionar (rama `feat/plataforma-completa`, con la migración `20261229000000_complete_platform` sin aplicar en Neon) — plataforma completa, 2026-12-29:** despacho e incidencias; recuperación de acceso y gestión desde Plataforma; ficha del viaje, buscadores, descargas y comprobante con fotos; portal del cliente, conductor y contenedores; flota, fotos, avisos, recordatorios (apagados) y alertas; registrar la entrega sin señal. Dos revisiones de seguridad (la segunda no halló fugas entre empresas; hallazgos corregidos) y una de pantallas en el navegador, que corrigió que la app del conductor no abría con un viaje asignado. Plan en `PLAN_PLATAFORMA_COMPLETA.md`; ADR-087, 088, 090, 092 y 093. Sin servicios externos, variables ni dependencias nuevas.

> **En Production (PR #65, `263f89c`, 2026-12-28; 3 migraciones aplicadas en Neon) — ADR-086:** correos a cliente y conductor (apagados por defecto), privacidad y términos (sin texto), logotipo, reglas de documentos, foto en documentos, contactos de cliente, campos de contenedor y carga peligrosa, seguimiento de incidencias, solicitudes rechazadas, seis roles nuevos, capacidad de flota, estado de suscripción y botón de demostración (solo local). Sin servicios externos, por decisión del dueño.

> **Production, 2026-12-27 (con aprobación del dueño):** PR #63 fusionado en `main` (`bbefe54`), que incluye el #62. Antes: respaldo de Neon verificado, `db:precheck` sin filas cruzadas y migraciones `20261227000000_same_tenant_links_and_trip_indexes` y `20261227010000_fleet_status_known` aplicadas (0 tablas sin RLS). Vercel en verde; `/login`, liveness y `health?scope=core` en 200. Sustituye los «En PR» de `fix/blindaje-datos` y `feat/pendientes-producto`. **No se probó con sesión iniciada en Production.**

> **En PR (rama `feat/pendientes-producto`, incluye el #62, sin tocar la nube) — pantallas que faltaban (ADR-085, 2026-12-27):** corregir un viaje antes de salir, duración, paradas, fotos desde operaciones, servicios autorizados del conductor, avisos en el portal, importar conductores y tarifas por CSV, contraseña con sesión abierta, reenviar o anular invitaciones, marca, edición de contenedores, carga peligrosa, cumplimiento y mantenimiento, y límites de plan. La migración es solo la del #62.

> **En PR (rama `fix/blindaje-datos`, CON migración, sin aplicar en la nube) — blindaje entre empresas:** la base rechaza en 23 tablas más una fila que apunte a otra empresa (DB-08), índices por viaje y el inicio carga solo lo que muestra (DB-10). El estado de la flota queda restringido por `CHECK` y un documento de cumplimiento exige una unidad existente. Adendas en ADR-067 y ADR-064.

> **PR #61 fusionado en `main` (`c06cb5e`, sin migración; salud 200, sin prueba con sesión) — restos de la auditoría:** el PDF de cumplimiento se fecha en hora de Panamá; tildes en el CSV de contenedores y en Feedback; un cargo de contenedor cerrado se puede pasar a las cuentas de un viaje; cada sugerencia de conductor lleva su propio riesgo y se quita el criterio de sincronización, que nunca se aplicaba; la pantalla muestra todas las excepciones vigentes (ya no las vencidas, ni corta en 50); la CI corre `test:db`.

> **PR #60 fusionado en `main` (`d73844f`, sin migración; `/login`, liveness y `health?scope=core` en 200, sin prueba con sesión) — detalles menores del ensayo:** plurales y tildes; la búsqueda marca las secciones fuera del plan; las listas de asignación van en una columna en escritorio; la cola sin señal ya no muestra un código; la incidencia del conductor se registra como «Incidencia»; ya no se crean avisos de «WhatsApp simulado» al enviar una solicitud ni al aprobar una entrega.

> **Ensayo local de la demostración, 2026-12-26 (`main` `30e88c7`, build de producción):** el guion se completa de principio a fin, sin fallos que impidan la demostración; quedan detalles menores de texto y la guía se ajustó. No se probó en la nube, con teléfono y cámara reales, ni la importación por CSV.

> **Production, 2026-12-26 (dato de la sesión principal, con aprobación del dueño):** PR #55 (`0d30829`), #56 (`b953e0d`), #57 (`27d36ec`) y #58 (`30e88c7`) fusionados. Respaldo de Neon verificado y migración `20261226000000_plan_features` aplicada antes de fusionar el #58: 2 empresas, 20 filas `grant.*` nuevas, Starter sin reportes PDF y 0 tablas sin RLS. Vercel en verde; `/login`, liveness y `health?scope=core` en 200. Sustituye los «En PR sin fusionar» de ADR-083 y ADR-084. **No se probó con sesión iniciada en Production.**

> **PR #57 fusionado en `main` (`27d36ec`, sin migración) — ADR-083. Dato de la sesión principal, 2026-12-26:** las cinco comprobaciones en verde, Vercel en verde y `/login`, liveness y `health?scope=core` en 200; sin prueba con sesión en Production. Sustituye el «En PR sin fusionar» de la matriz de permisos.

> **En PR sin fusionar (rama `claude/planes-autz06`, con migración solo de datos, sin tocar la nube) — ADR-084 (AUTZ-06):** las funciones se aplican según el plan actual. Starter no incluye reportes PDF, rentabilidad, contenedores, carga peligrosa ni seguimiento/ubicación; con el tope lleno no se crean usuarios ni conductores (los documentos solo avisan). Las empresas existentes (por la migración `20261226000000_plan_features`) y las de demostración conservan todo. **Aplicar la migración antes de desplegar el código.**

> **Production, 2026-12-25 (dato de la sesión principal, con aprobación del dueño):** respaldo de Neon verificado; migraciones `20261225200000` y `20261225210000` aplicadas; PR #55 (`0d30829`) y #56 (`b953e0d`) fusionados; Vercel en verde y `/login`, liveness y `health?scope=core` en 200; `billing:backfill` en modo lista dio 0 marcas. **No se probó con sesión iniciada en Production.**

> **En PR sin fusionar (rama `claude/permisos-autz07-c23b28`, sin migración, sin tocar la nube) — ADR-083 (AUTZ-07):** la matriz `src/lib/domain/tenant-permissions.ts` es la única fuente de quién puede qué; una prueba prohíbe listas de roles nuevas. Los botones que el servidor rechazaba ya no salen. Cambios aprobados: el administrador asigna viajes y aprueba o rechaza entregas; el gerente de operaciones ya no registra la entrega en nombre del conductor. No cambia crear viajes ni aceptar solicitudes.

> **Fusionado (PR #56, `b953e0d`; migración aplicada en Neon el 2026-12-25) — ADR-082:** los cinco arreglos aprobados tras el ensayo. La entrega ya no exige archivo si hay una foto capturada liberada, y el formulario se oculta al enviar; con Cumplimiento apagado los viajes no muestran «Información incompleta»; la asignación muestra nombres y el conductor ve contacto e instrucciones del sitio de su viaje (no en la vista sin señal); la auditoría y la plataforma se leen en español, sin «tenant», «TRIAL» ni identificadores de servicios; el pie por defecto lleva tilde (`20261225210000_footer_text_accent`).

> **En PR sin fusionar (rama `claude/ensayo-demo-local`, sin migración, sin tocar la nube) — ensayo de la demostración:** se recorrió `DEMO_EMPRESA_GUIDE.md` en local con cada rol. Se corrigió: las fotos de «Capturar foto» se quedaban en «Pendiente» y no se unían a la entrega; «Cambiar plan» venía marcado en «Demo»; «Configuración» tenía otro menú y mostraba claves `module.*`; la activación de MFA se salía de la pantalla en teléfono; en Seguridad la columna MFA salía cortada; el aviso «sin conexión» no se quitaba; y varios textos sin tilde o con códigos de rol. La guía queda ajustada a las pantallas. Sin corregir, por ser decisiones: ver `HANDOFF_LATEST.md`.

> **Fusionado (PR #55, `0d30829`; migración aplicada en Neon el 2026-12-25) — ADR-081 (FIN-13):** facturación y rentabilidad calculan el mismo cobro: la tarifa (o la línea «Tarifa base») más los recargos facturables, sin ITBMS. Un viaje cerrado sin marcar cuenta como ingreso «por facturar»; marcar crea la línea base y congela el total; un viaje facturado no admite cambios de ingresos sin anular la marca. El script `pnpm billing:backfill` se ejecutó en la nube solo en modo lista: 0 marcas.

> **Fusionado (PR #54, `f658e03`; sin migración) — ensayo de la demostración:** se recorrió `DEMO_EMPRESA_GUIDE.md` en local con cada rol. Se corrigió: las fotos de «Capturar foto» se quedaban en «Pendiente» y no se unían a la entrega; «Cambiar plan» venía marcado en «Demo»; «Configuración» tenía otro menú y mostraba claves `module.*`; la activación de MFA se salía de la pantalla en teléfono; en Seguridad la columna MFA salía cortada; el aviso «sin conexión» no se quitaba; y varios textos sin tilde o con códigos de rol. La guía queda ajustada a las pantallas. Sin corregir, por ser decisiones: ver `HANDOFF_LATEST.md`.

> **Fusionado (PR #53, `2db844c`; rama `claude/cierre-pendientes-s1`, sin migración):** tres pendientes técnicos. Las pruebas de navegador cargan `.env.local` si `DATABASE_URL` no está exportada; la pantalla del conductor deja de avisar por `getServerSnapshot`; las cifras de Cumplimiento (pantalla y panel de inicio) se cuentan en la base con las mismas reglas (adenda de ADR-069).

> **En PR sin fusionar (rama `claude/demo-navegacion-portal`, sin migración, sin tocar la nube) — ADR-080:** un solo menú para el centro de control y la administración (cada rol ve solo lo que ya podía abrir; no cambian permisos); el portal del cliente tiene búsqueda en el servidor y barra inferior en el teléfono; `.env.example` copiado tal cual ya no rompe el seed ni los envíos del conductor.

> **En PR sin fusionar (rama `claude/pendientes-tecnicos`, sin migración, sin tocar la nube) — ADR-079:** el cambio y su constancia en la auditoría se confirman juntos: si la constancia no se puede escribir, el cambio se revierte (salvo los cortes que la persona hace sobre lo suyo, como cerrar sesión). El mantenimiento diario borra las filas de `mfa_challenges` de hace más de un día (ADR-078). Corregida la prueba intermitente `ATTACHMENT-E2E-004` (solo cambia la prueba).

> **PR #50 fusionado en `main` (`879588d`, sin migración):** repetir `pnpm db:seed` ya no devuelve a su estado inicial un viaje demo en el que alguien registró una entrega; antes la dejaba guardada pero sin poder revisarse. Se detectó con una revisión de solo lectura de la nube (un viaje demo con una entrega del 2026-12-23). La nube sigue sin sembrar.

> **PR #49 fusionado en `main` (`25abf66`, rama `feat/seg-08-revalidacion`, sin migración) — ADR-078 (SEG-08):** antes de cambiar roles o accesos, activar integraciones y anular, el servidor exige haber demostrado la identidad en los últimos 15 minutos en esa sesión. Quien acaba de entrar no ve nada; después se abre una ventana que pide el código, la huella o llave, o la contraseña (cuentas sin segundo factor). Cortar un acceso no lo pide.

> **PR #48 fusionado en `main` (`b022cad`, sin migración; la nube no se ha sembrado):** los datos de `pnpm db:seed` permiten recorrer la entrega completa: la entrega «Evidencia enviada» trae una foto ficticia liberada y firma PNG (se aprueba y el PDF sale firmado), y el viaje cerrado trae foto publicada y PDF. La demostración de la nube no cambia hasta que se siembre allí, con aprobación del dueño.

> **PR #47 fusionado en `main` (`9ec435d`, sin migración):** contenedores, carga peligrosa y cumplimiento se paginan de 20 en 20, con contadores de toda la empresa (adenda de ADR-069); las descargas CSV siguen completas. Además se corrigieron tres pruebas E2E intermitentes (firma bajo la cabecera, esperas cortas, service worker y auditoría leídos antes de tiempo); solo cambian las pruebas.

> **PR #46 fusionado en `main` (`1f823ab`) y desplegado, con su migración aplicada en Neon el 2026-12-24 (dato de la sesión principal) — ADR-076:** un código TOTP aceptado no vuelve a servir para la cuenta, ni uno anterior a él, también con peticiones simultáneas. Tras usar un código hay que esperar al siguiente (hasta 30 s). La migración es `20261223180000_totp_single_use`; sin la columna no puede entrar nadie (`docs/MERGE_PLAN_ADR076.md`).

> **PR #45 fusionado en `main` (`26e3e16`, sin migración) — ADR-077:** no se aprueba una entrega sin al menos una foto liberada (un PDF no cuenta) y el mensaje del conductor para el cliente queda pendiente hasta que operaciones lo publica, corrige o descarta. La foto de la entrega de demostración se añadió después (PR #48).

> **Cierre del 2026-12-23 (datos de la sesión principal; los de la nube no se verificaron al escribir esto):** #33 y #35 a #41, #38 (`bd3c67e`) y #34 (`49697fa`) están fusionados y no quedan PR de código abiertos. Las migraciones `20261223060000_passkeys` y `20261223045502_live_location` se aplicaron en Neon con `nci_app`; las tablas quedaron con ese dueño, ninguna sin RLS y ninguna migración fallida. Vercel en `success`; `/login`, liveness y `health?scope=core` en 200. El dueño probó la huella con su cuenta en Production y confirmó que funcionó (dato de la sesión principal; sin detalle de aparato ni navegador). Sin probar: la pantalla del conductor con sesión y teléfono real.

> **PR #34 fusionado en `main` (`49697fa`), con su migración aplicada en Neon (dato de la sesión principal) — ADR-073:** ubicación en vivo del conductor. Módulo `live_position` apagado y **bloqueado** hasta que se declare revisado el texto de consentimiento (`LIVE_LOCATION_LEGAL_REVIEW`). Consentimiento propio y revocable, pausa en el servidor, solo durante un viaje en curso, borrado antes de 7 días, visible para propietario, administrador y operaciones. Envía la pantalla abierta o Traccar Client (**sin probar en un teléfono**).

> **PR #38 fusionado en `main` (`bd3c67e`), con su migración aplicada en Neon (dato de la sesión principal) — ADR-074:** huella o llave de acceso (WebAuthn) como segundo factor adicional al código TOTP; el TOTP y los códigos de recuperación no cambian. Alta y baja piden contraseña y código; los desafíos son de un solo uso. Las llaves quedan atadas al dominio configurado. El dueño probó la huella con su cuenta en Production y confirmó que funcionó (dato de la sesión principal; sin detalle de aparato ni navegador).

> **PR #36 fusionado en `main` (`3785f1e`, sin migración) — ADR-072:** con el viaje en ruta se puede cambiar unidad, equipo o conductor, con motivo interno obligatorio y las mismas guardas de la asignación. El viaje conserva su estado; el conductor anterior deja de verlo y sus pasos en cola se rechazan. Las fotos y los incidentes que registró antes del cambio entran hasta 72 h después, marcados como subidos tras el cambio (la hora la declara su teléfono y puede falsearse: riesgo aceptado por el dueño). Un incidente tardío avisa a operaciones (decisión del dueño); su mensaje al cliente no se publica.

> **2026-12-23, hecho — ADR-075:** la app publicada usa Neon (Postgres) y Cloudflare R2 (archivos) en vez de Supabase. Respaldo diario fuera del equipo instalado y restauración probada. El proyecto de Supabase `nci-lct-staging` se borró ese día con el OK del dueño. El antivirus de Fly no responde (ya fallaba antes del cambio).

> **PR #41 fusionado en `main` (`81e2548`, sin migración; guion no ejecutado en la nube):** guion de una sola vez para regenerar esos comprobantes (`pnpm pod:regenerate`, por defecto solo lista). Ejecutarlo contra la nube necesita aprobación del dueño.

> **PR #39 fusionado en `main` (`b26f9bb`) (rama `claude/seguridad-reporta-incidencias`, sin migración) — cambio a ADR-070:** por decisión del dueño, el responsable de seguridad vuelve a registrar incidencias. No hace el seguimiento.

> **PR #40 fusionado en `main` (`57075bc`) y desplegado (Vercel success 2026-12-23 14:26:20 UTC, dato de la sesión principal):** los comprobantes vuelven a llevar la firma. En la ventana sin firma (06:16:56 a 14:26:20 UTC de ese día) no hubo ninguna aprobación: no hay que regenerar nada (dato de la sesión principal).

> **PR #37 fusionado en `main` (`1e1ecc4`) (rama `claude/conductor-sin-senal`, sin migración, sin servicios nuevos) — ADR-071 (D9):** el conductor puede cerrar y abrir la app sin señal y ve sus viajes en solo lectura, desde una copia mínima en el teléfono que se borra al salir o al entrar otra persona o empresa y caduca a las 24 horas. No se guarda ninguna página con sesión. Sin probar en un teléfono real.

> **PR #35 fusionado en `main` (`170115a`) (rama `claude/viajes-activos-paginados`, sin migración, sin tocar la nube) — ADR-069:** la lista de viajes activos se pagina de 20 en 20 con totales reales (también el tablero, con «Ver N más en la lista»), y los enlaces directos abren la página donde está el viaje. Un formulario con un id cambiado, inexistente o de otra empresa contesta en el propio formulario, con el mismo mensaje en los tres casos. Los 10 lotes anteriores están fusionados (último PR #32, `6de6aa8`).

> **PR #33 fusionado en `main` (`9bc3e9d`, sin migración, sin servicios nuevos) — ADR-070:** cierre de los pendientes de la auditoría: permisos de estado, incidencias y evidencia; dinero, fechas y topes de exportación; intentos sobre la cuenta, restablecimiento, integraciones solo del propietario, aislamiento del contexto de IA, búsquedas con `%`/`_`, firma dañada en el POD y puntos de ruta solo en demos. Las decisiones que quedan están en `BACKLOG.md`. Nada tocado en la nube.

> **PR #32 fusionado en `main` (`6de6aa8`) y desplegado (sin migración):** lote 10 del plan de arreglos. Contraste del botón naranja y de las pestañas, foco sobre la barra inferior, un título por pantalla, «Página no encontrada» ante ids rotos o inexistentes con salida al panel, Esc en el buscador, tablas alcanzables con teclado, tildes, evidencia que no cambia de estado si el archivo no sube, y el identificador de empresa «pod» reservado. Índices (DB-10) medidos y no añadidos. Comprobación tras el despliegue, hecha por la sesión principal (no repetida aquí): Vercel success; `/login`, liveness y `health?scope=core` 200; `health` 503 por el antivirus.

> **PR #31 fusionado en `main` (`da8f33a`, 2026-12-13, sin migración) — ADR-068:** lote 9 del plan de arreglos. El copiloto muestra un informe calculado aquí (INT-03); la IA externa queda apagada hasta la revisión legal y, cuando se encienda, sin nombres ni texto libre, con topes (INT-04, INT-05, INT-07); las integraciones sin proveedor se ocultan y se rechazan (INT-09); la ruta no se vuelve a pedir (INT-10) y se retiran controles sin salida (COD-21). No probado contra DeepSeek real.

> **PR #30 fusionado en `main` (`9a15d67`, 2026-12-13) y desplegado (ADR-067, migración `20261214000000_tenant_integrity_and_rls` ya aplicada en la nube):** lote 8 del plan de arreglos. La base impide cuentas y roles duplicados, filas cruzadas entre empresas e importes negativos, con RLS en 76/76 tablas (DB-07/08/09); se cierran las carreras de asignación, guardado y archivos (DB-06, DB-14, CR-04, INT-13); las alertas vuelven a avisar y los correos fallidos se reintentan (INT-01, INT-12); CSP sin scripts en línea (SEG-11); clave MFA pública rechazada y menos datos sensibles guardados (SEG-10, SEG-12). **Falta que el dueño pruebe un acceso con MFA.** El criterio del lote sigue sin cumplirse: no hay respaldo diario fuera del equipo ni aviso de caída hasta que el dueño siga `docs/OPERATIONS_BACKUP_AND_ALERTS.md`. No se empieza otro lote sin que el dueño lo decida.

> **PR #29 fusionado en `main` (`ed92e49`, 2026-12-13) y desplegado (ADR-066, sin migración, sin servicios nuevos):** lote 7 del plan de arreglos (uso sin conexión y app instalada). La cola responde 401 en vez de redirigir y se conserva hasta volver a entrar (COD-08); un comando inválido se rechaza solo (COD-06); los errores de la cola de oficina se ven y se descartan, sin duplicados (COD-07, DB-12); el conductor ve sus pasos pendientes en orden y con el viaje (UI-03); «Sin conexión» es una página autónoma (UI-01/02); la app instalada arranca en `/inicio` (UI-09); avisa cuando hay versión nueva (UI-06); al salir no quedan colas ni fotos, y las de más de 7 días se purgan aunque no se hayan enviado (SEG-09, ADR-012). D9 (abrir la app sin señal) se hizo después (PR #37). Sin comprobar en Production, en un teléfono real ni como app instalada. No se empieza otro lote sin que el dueño lo decida.

> **PR #28 fusionado en `main` (`641ad3a`, 2026-12-13) y desplegado (ADR-065, migración ya aplicada en la nube):** lote 6 del plan de arreglos. El portal, el historial, las incidencias y la actividad se recorren enteros con totales reales y el historial enlaza el POD (DB-03); los formularios dicen el dato inválido junto al campo sin borrar lo escrito (UI-07, COD-19, CR-02); las acciones delicadas, incluida la cancelación de viaje o solicitud, piden confirmación (UI-08); las incidencias se marcan «En atención» o «Resuelta» con nota interna (COD-18); los datos de contenedor se piden solo en los servicios marcados (COD-17); un viaje se puede reprogramar con motivo interno y nueva revisión de choques (COD-12); la casilla «Facturable al cliente» desmarcada ya se respeta. Las pantallas no se han comprobado con sesión en Production. No se empieza otro lote sin que el dueño lo decida.

> **PR #27 fusionado en `main` (`4e65308`, 2026-12-13) y desplegado (ADR-064, migración ya aplicada en la nube):** lote 5 del plan de arreglos. Un documento vencido bloquea la asignación aunque nadie lo haya verificado y «Pendiente» solo avisa (COD-02, D5); las fechas sin hora ya no salen un día antes (COD-11); el contenedor tiene relojes de demora y detención con sus días libres, fechas corregibles y cargo con monto (FIN-04/05, D4); el horario semanal se guarda (COD-13); el recomendador y la asignación usan la misma regla de solape (COD-14, DB-05); carga peligrosa se aprueba solo al final, se vuelve a comprobar al despachar y la orden se corrige (COD-15). Las pantallas no se han comprobado con sesión en Production. No se empieza otro lote sin que el dueño lo decida.

> **PR #26 fusionado en `main` (`4d35ae7`, 2026-12-12) y desplegado (ADR-063, migración ya aplicada en la nube):** parte del lote 4 del plan de arreglos. Los montos admiten centavos (FIN-01), una línea financiera se puede anular con motivo y queda auditada (FIN-02) y «Listos para facturar» ya no oculta viajes (FIN-03). Del lote 4 quedan FIN-06 a FIN-11, FIN-13 y DB-15. No se empieza otro lote sin que el dueño lo decida.

> **PR #25 fusionado en `main` (`9fb6ecc`, 2026-12-12) y en Production (ADR-062, sin migración):** parte del lote 3 del plan de arreglos. El botón del conductor ya no reenvía el estado anterior (COD-01); no se registra evidencia sin firma con trazos ni con receptor precargado (COD-04); operaciones ve las instrucciones y respuestas del cliente (COD-03); un fallo temporal al subir una foto se reintenta en vez de perderse (COD-05); una foto rechazada no vuelve a publicarse (CR-01). Del lote 3 quedan COD-09, COD-10, CR-02, CR-03, SEG-03, AUTZ-01/02/03 y DB-11. El lote 4 no se ha empezado: lo decide el dueño.

> **Fusionada a `main` (2026-12-12, PR #23, `c1a251a`, sin migración; Production READY `dpl_Dq4Rv7X6…`, `/login` y liveness 200, `/api/internal/health` 503 por el antivirus ya conocido; las pantallas nuevas no se vieron con sesión en Production; el PR #24, `41139cb`, solo cambió pruebas) — ADR-061:** lote 2 del plan de arreglos (cuentas, alta de empresa y consentimiento). Una empresa ya no puede fijar la contraseña de otra cuenta ni adueñarse de un correo ajeno (SEG-01, D6 aplicada); `mfa.ts` ya no publica funciones sin sesión (SEG-02) y una prueba estática vigila toda la superficie `"use server"`; el login se limita también por IP y por cuenta (SEG-04); el «Motor IA» ya no autoriza enviar datos a DeepSeek: hace falta un consentimiento aparte del propietario y el texto de la pantalla dejó de decir que no hay IA externa (INT-02; **D7 sigue sin decidir**); el correo de soporte se captura al crear la empresa y se edita en Configuración, y los avisos ya no salen hacia `soporte@nci.local` (INT-11); el modo soporte caduca (AUTZ-05); la revocación de sesiones al restablecer contraseña va en la misma transacción (CR-07). Pendiente de este lote: AUTZ-04/06/07, SEG-07 (TOTP reutilizable, que pide una columna), SEG-08.

> **Fusionada a `main` (2026-12-11, PR #22, `0104cd5`, sin migración; Production READY `dpl_6AtnDicZ…`, `/login` y liveness 200, sin fuentes de Google en el HTML; el repintado no se probó con sesión en Production) — ADR-060:** Next 16.5.1 (la pantalla del build de producción se repinta al guardar), sharp 0.35.6, nodemailer 10.6.6 y zod 4.6.7; la E2E de CI corre contra `next start` en UTC; `pnpm security:audit` falla ante HIGH/CRITICAL sin excepción vigente; workflows con `permissions` y acciones fijadas por SHA; fuente Archivo alojada en el repositorio. CI del PR en verde (incluida la E2E contra `next start`).

> **En revisión (rama `fix/driver-duplicate-render`, solo pruebas, sin migración):** causa de los «strict mode violation» intermitentes de la E2E (`driver sees assigned trips only`, `E2E-FLOW-001`, «Sin conductor»): durante el streaming de `loading.tsx` el DOM contiene unas decenas de ms una copia oculta de la página (`<div hidden id="S:0">`); el usuario nunca la ve. Se espera a que termine el streaming en las pruebas (`tests/e2e/helpers/streaming.ts`) y `STREAM-DUP-001` fija que no hay copia visible. La app no cambió.

> **En revisión (rama `fase5/lote1-build-produccion`, sin migración, sin servicios nuevos) — ADR-060:** Next 16.5.1 (la pantalla del build de producción se repinta al guardar), sharp 0.35.6, nodemailer 10.6.6 y zod 4.6.7; la E2E de CI corre contra `next start` en UTC; `pnpm security:audit` falla ante HIGH/CRITICAL sin excepción vigente; workflows con `permissions` y acciones fijadas por SHA; fuente Archivo alojada en el repositorio. Verificado solo en local; nada en Vercel ni staging.

> **Fusionada a `main` (2026-12-11, PR #21, `9d3777d`, sin migración; Production READY `dpl_CUJ939XS…`, `/login` y liveness 200; textos no revisados con sesión en Production):** preparación de la demostración con una empresa. Se corrigieron ~40 textos visibles sin tilde (estados «En tránsito» y «Documentación disponible», insignia «Sin conexión», pantallas de administración, mensajes de error) y se añadieron `DEMO_EMPRESA_GUIDE.md` y `PRODUCTION_LAUNCH_PLAN.md`. Nada de infraestructura cambió.

> **Fusionada a `main` (2026-12-08, PR #20, `64550a5`, sin migración; Production READY `dpl_BzJwdPFv…`, `/login` y liveness 200; la descarga no se probó con sesión en Production):** el cliente ya puede descargar el POD desde «Documentos autorizados» del portal (addendum de ADR-059).

> **Fusionada a `main` (2026-12-07, PR #19, `4e741c7`, sin migración; Production READY `dpl_7H8naDw5…`, `/login` y liveness 200; la pantalla nueva no se vio con sesión en Production):** (ADR-059) propietario, administrador y gerente de operaciones ven fotos, archivos y firma de la entrega desde la tarjeta del viaje, antes de aprobar. Hallazgo previo: el POD en «Documentos autorizados» del portal respondía 403 (corregido en el PR #20).

> **Fusionada a `main` (2026-12-07, PR #18, `5edbdae`, sin migración; Production READY `dpl_6RT25SbR…`, `/login` y liveness 200; módulo apagado, no probado con sesión en Production ni en un teléfono):** ADR-057 en BORRADOR (estimación de ruta y ubicación en vivo) e investigación fechada en `ROUTES_AND_LIVE_LOCATION_RESEARCH.md`. Implementado solo el módulo `navigation_links` (**apagado**): botones «Google Maps» y «Waze» en la app del conductor, sin clave ni costo. Hallazgos de la revisión: la ETA visible era «recogida + 4 h», el mapa del centro de control y del portal era de demostración (ambos corregidos en el PR #17, ya fusionado) y el cálculo de ruta no tiene pantalla para cargar paradas. Pendiente: decisiones del dueño (ADR-057).

> **Fusionada a `main` (2026-12-07, PR #17, `c521348`, sin migración; Production READY `dpl_A8Agdw…`, `/login` y liveness 200):** (ADR-058) un viaje nuevo nace sin ETA (antes: hora programada + 4 h); operaciones la escribe en la tarjeta del viaje. El mapa «GPS Demo» solo aparece en empresas marcadas como demo. Viajes ya creados: en la nube solo hay empresas demo, nada que limpiar (conteo de solo lectura, repetido antes de fusionar).

> **Rama `fase4/ui-tactil` (fusionada el 2026-12-06, PR #16, `63cd84e`, desplegada en Production; sin migración):** correcciones del recorrido móvil en Production (addendum de ADR-056). El aviso «Instalar aplicación»/«Nueva versión» ya no tapa la barra inferior móvil (se apoya encima por debajo de `lg`), sus botones miden 44 px y el objetivo táctil mínimo con puntero táctil sube de 40 a 44 px.

> **Rama `fase4/ui-premium` (fusionada el 2026-12-06, PR #15, `f31ca31`; sin migración):** auditoría de interfaz con herramienta repetible y rediseño responsive (ADR-056). Cero desbordes horizontales en 116 mediciones (antes: 7 pantallas a 375 px, hasta 528 px); botones con el tamaño y peso del sistema de diseño; objetivos táctiles de 40 px; barra inferior móvil (Hoy · Viajes · Clientes · Flota · Más); tablas apiladas como tarjetas en teléfono; búsqueda global Ctrl/Cmd+K (pantallas y registros del tenant, con permisos por rol y pruebas de aislamiento); foco del menú móvil; cabecera del conductor legible. Identidad visual sin cambios (el dueño eligió «Refinar la actual»). Verificado: tsc, lint, 2073 unitarias, 153 de BD, security:check, build y E2E completa 134 + 2 intermitentes, 0 fallos (ver `VERIFICATION_LATEST.md`).

> **Fusionada a `main` (2026-12-06, PR #14, `df3c6fd`, sin migración; Production READY `dpl_9Qw93oDD…`, `/login` y liveness 200, el login muestra «Contraseña»; CI 5/5):** (ADR-055) correcciones de interfaz del recorrido con sesión en Production: tildes y eñes en los textos visibles, fechas día/mes en hora de Panamá (`formatDate`/`formatDay`), el centro de control muestra el estado de los archivos de evidencia que aún no se liberaron y los enlaces de `/trips` ya no se precargan. Fusionada con OK del dueño. Descargar la evidencia desde el centro de control sigue pendiente (permisos por rol).

> **Fusionada a `main` (2026-12-05, PR #13, `836bab1`, sin migración; Production READY, `/login` y liveness 200, `image_cdr` sano en Production):** reconstrucción de imágenes (ADR-054). Interruptor `IMAGE_CDR_RELEASE_WITHOUT_AV=true` ENCENDIDO en Vercel (Production y Preview) con OK del dueño el 2026-12-05 y Production redesplegada; la primera liberación real en la nube aún no se observó (llega con la próxima foto subida o el cron de las 09:00 UTC). Las fotos JPEG/PNG/WebP se decodifican y vuelven a codificar con sharp al subirlas (sin EXIF/GPS ni bytes ocultos; una imagen dañada se rechaza con un mensaje). Con la variable `IMAGE_CDR_RELEASE_WITHOUT_AV=true` (apagada por defecto) las imágenes se publican aunque el antivirus esté apagado; los PDF siguen esperando al antivirus. Chequeo de salud `image_cdr` para confirmar en Vercel que sharp funciona antes de encenderla. Sin migración.

> **Fusionada a `main` (2026-12-05, PR #12, `ae14012`; migración aplicada en staging con OK del dueño; Production READY, `/login` 200):** aviso de servicio por kilometraje (ADR-053): odómetro por vehículo (`vehicles.odometer_km/odometer_at`, migración aditiva `20261205140000_vehicle_odometer`), registro manual con «corrección» y captura automática al completar una orden con odómetro, aviso a 1 000 km o menos. ADR-052: la clave foránea orden→activo se **difiere** (los códigos son inmutables y los activos no se borran).

> **Fusionada a `main` (2026-12-05, PR #10, `45de7a2`; Production READY, `/login` 200):** índice `(tenantId, scheduledAt)` en viajes (ADR-051). Migración `20261205112301_trip_scheduled_at_index` aplicada en la base local **y en staging** (con OK del dueño; RLS 76/76, 0 privilegios `anon`/`authenticated`).

> **Fusionada a `main` (2026-12-05, PR #9, `f656010`, sin migración; Production READY, `/login` 200):** la rentabilidad lee las líneas por páginas y avisa (pantalla) o rechaza con 422 (PDF/CSV) cuando las cifras serían parciales (ADR-050).

> **Fusionada a `main` (2026-12-05, PR #8, `8b4fd3c`, sin migración; Production READY, `/login` 200):** la guarda de asignación encuentra órdenes antiguas con otras mayúsculas o espacios y `/maintenance` lista y permite corregir las órdenes con activo desconocido (ADR-049).

> **Fusionada a `main` (2026-12-04, PR #7, `12bdb8e`, sin migración; Production READY, `/login` 200):** el código del activo de una orden de mantenimiento debe existir en la flota del tenant (ADR-048); se guarda el código canónico y la casilla «Bloquea el equipo» desmarcada ahora funciona.

> **Fusionada a `main` (2026-12-04, PR #6, `b5f1efe`, sin migración; Production READY, `/login` 200):** rentabilidad por periodo (ADR-047): selector de periodo (todo, este mes, mes anterior, 30/90 días, este año, rango personalizado) en la pantalla Rentabilidad, con el mismo periodo en el PDF y el CSV; días de Panamá; mantenimiento por fecha de finalización.

---

> **Fusionada a `main` (2026-12-04, PR #5, `214f6cc`, sin migración; Production READY):** rentabilidad por activo (ADR-046): conductor agrupado por id, nueva tabla «Por remolque o chasis» y margen neto de vehículo/remolque con el mantenimiento completado descontado; códigos sin activo marcados. El dueño aprobó la fusión; `/login` responde 200 en Production.

> **Fusionada a `main` (2026-12-04, PR #4, `4f6bc56`, sin migración; Production READY):** «Servicios por vencer» (ADR-045): aviso de mantenimiento preventivo por fecha (vencido / por vencer a 30 días) en `/maintenance` y en la bandeja del Resumen, solo con el módulo `maintenance` encendido y rol con acceso. El dueño aprobó la fusión; `/login` responde 200 en Production.

> **Fusionado a `main` el 2026-12-04 (PR #3, `9b96382`) y desplegado en Production (READY; liveness 200; sin errores de runtime):** enlace de seguimiento público para el cliente final con correos de hitos (ADR-043) y posición del conductor al cambiar de estado con consentimiento (ADR-044). Ambos módulos apagados por defecto. Migración `20261204131432_…` aplicada en local y en staging (2026-12-04, con OK del dueño; RLS 76/76, 0 privilegios anon/authenticated). Los módulos `tracking` y `driver_position` siguen apagados por defecto: ninguna empresa los verá hasta que se enciendan en Configuración → Módulos. `driver_position` no debe activarse en una empresa real sin revisión legal del texto de consentimiento. El texto de consentimiento es borrador pendiente de revisión legal. ADR-042: supuestos confirmados por el dueño.

> **Fusionado a `main` el 2026-12-04 (PR #2, `09204cf`):** Fase 2 (menú y módulos opcionales), Fase 3 punto 2 (tarifario y «Listo para facturar») y CI de E2E arreglado (ADR-041). Production desplegada (liveness 200). El health público responde 503 a propósito: el antivirus está apagado en staging (ADR-036, addendum 2026-12-04); las subidas se aceptan en cuarentena como «Esperando escaneo».

## Fase 3, punto 2 (2026-12-03, fusionada a `main` el 2026-12-04 — ADR-042)

Tarifario por cliente × servicio, lista «Listo para facturar» (viajes CLOSED con tarifa), marca de facturado con monto congelado y CSV, dentro del módulo `finance`. No emite facturas ni toca la DGI. Migración aditiva aplicada en local y en staging (2026-12-04); código fusionado a `main` y desplegado; no verificado en la nube con sesión (`/finance/billing`).

## Fase 2 (cortes 1 y 2, 2026-12-03, fusionada a `main` el 2026-12-04 — ADR-039)

Corte 2: las acciones de servidor de los módulos apagados también quedan bloqueadas; el Resumen muestra las fases de despacho con conteos y la bandeja «Requiere su atención» (reglas puras, sin IA); `/trips?fase=` filtra por fase; al invitar usuarios se ofrecen tres perfiles (Despachador, Conductor, Administrador) con «Avanzado» aparte; Resumen sin desborde en móvil. E2E completa 115 + 4 intermitentes, 0 fallos. ADR-040 (Fase 3) es solo propuesta.

Menú único en seis secciones y módulos opcionales por tenant (contenedores, hazmat, mantenimiento, cumplimiento, rentabilidad) con interruptor en Configuración → Módulos. Sin migración. E2E completa local 120 + 1 intermitente, 0 fallos. Sin antivirus en la nube las subidas quedan en cuarentena («Esperando escaneo») hasta que haya uno (ADR-036).

## Fase 1 de simplificación (ADR-038)

> **CI de E2E:** estuvo roto del 2026-11-13 al 2026-12-04 (imagen de MinIO retirada); arreglado en ADR-041.

Un tenant nuevo ya puede llegar solo a su primer viaje asignado: catálogos en autoservicio (clientes, flota, lugares, tipos de servicio con plantillas), "Nuevo viaje" creado por operaciones, equipo opcional según el tipo de servicio y la lista "Primeros pasos" en el Resumen. Migración aditiva `20261115181215_…` (aplicada a la BD local y, el 2026-11-16, a Supabase staging; fusionada a `main` el 2026-11-16 mediante el PR #1, con Preview verificado). Incluye importación CSV, acceso de clientes al portal y vínculo conductor↔cuenta. Cubierto además por `pnpm test:db` (47 pruebas con PostgreSQL local real: referencias, concurrencia, límites de plan, importación CSV, consultas y esquema). Las invitaciones al equipo ya funcionan de punta a punta (`/invitacion/[token]`). Cubierto por E2E de roles, aislamiento entre empresas y límites de plan, y el día/hora de la empresa (Panamá) ya no depende de la zona del servidor. Pendiente: confirmar cifras de plan y desplegar a staging. Detalle y riesgos en ADR-038 y `HANDOFF_LATEST.md`.

Anterior: 2026-11-13

## Endurecimiento para producción (ADR-037)

Una auditoría de solo lectura (6 lentes, verificación adversarial; 46 hallazgos, 40 confirmados,
ninguno crítico) se corrigió y se revisó con revisores independientes:

- **Correo único** (Resend por SMTP, con timeouts); nunca aborta una acción ya confirmada ni lleva
  contraseñas (enlace de un solo uso). `getAppBaseUrl()` sin fallback a `localhost` fuera de local.
- **Autorización:** regla de roles de propietario, páginas operativas con `tenant.view` (el
  conductor ya no abre el centro de control), la API de sincronización exige tenant activo y MFA,
  la evidencia nace `INTERNAL` y solo la publica la aprobación, las transiciones de evidencia solo
  existen por sus flujos dedicados.
- **Subidas:** 3 MiB por archivo y `bodySizeLimit` 4 mb (tope de Vercel ~4,5 MB); el navegador
  recodifica las fotos.
- **Cron diario** de mantenimiento (`CRON_SECRET`), caché del health público y límite de uso atómico.
- **Entorno fail-closed** (`APP_ENV` inválido lanza), guards de host en seed y `db:reset`,
  `prod:bootstrap`, `db:deploy`, `demo:purge`, respaldos contra Supabase (simulacro real hecho).
- **Frontend:** service worker con lista blanca, `robots`/`sitemap`/metadatos (indexable solo con
  `APP_ENV=production`), contraste AA, acentos y páginas 404 y de error en español.
- **Configurado el 2026-11-13 con los conectores:** `MAIL_PASSWORD` (Resend, solo envío, dominio
  `nciautomation.com`), `CRON_SECRET` (Production) y `APP_ENV=production` (Production; Preview
  sigue en `staging`). Cron verificado de punta a punta.
- **Clave S3 cargada (2026-11-13):** el health público responde 200 HEALTHY.
- **Pendiente:** probar una subida real de evidencia y un correo real desde la app (con sesión) y,
  opcional, `OPS_ALERT_EMAIL`.

## Staging en la nube (ADR-036) y rediseño de la cara pública

- **Perfiles `APP_ENV` (local | staging | production).** Fuera de local:
  - no se muestran credenciales demo;
  - el storage no acepta las claves por defecto de MinIO;
  - el seed exige `SEED_PASSWORD` y `SEED_TOTP_SECRET`.
- **Supabase `nci-lct-staging`** (us-east-1) con el rol `nci_app`:
  - migrado, endurecido (RLS 70/70, Data API cerrada) y sembrado;
  - bucket privado `nci-lct-staging`.
- **Antivirus por gateway HTTPS con token** (`HttpAntivirusProvider` +
  `infra/clamav-gateway`), con destino Fly.io.
- **Repo público** `carlos2190alfredo-spec/nci-logistics-control-tower`.
- **Rediseño "Manifiesto del istmo"** (`docs/design/CREATIVE_DIRECTION.md`):
  - landing, login y portal del cliente;
  - los paneles internos heredan los neutros cálidos y la tipografía Archivo en títulos;
  - componentes `IsthmusRoute` y `ManifestProgress`.
- **Pendiente:**
  - desplegar Vercel y Fly;
  - credenciales S3 y SMTP (Resend) cargadas por el dueño;
  - verificación en staging.

## Datos locales y E2E (2026-11-12, tras ADR-035)

- El seed refresca al re-ejecutarse los vencimientos de cumplimiento y las fechas de
  contenedores, que son relativos a "hoy". La póliza VH-1 vence el 2027-01-31.
- `pnpm e2e:cleanup` (dry-run por defecto; `--apply` borra) elimina los viajes que dejan
  los E2E en tenants demo y conserva los del seed. La DB local quedó con 10 + 5 viajes.
- ClamAV local debe estar arriba para `file-security` y E2E-FLOW-001:
  `docker compose up -d clamav`.
- E2E completa: 103/103 en verde, sin reintentos, desde DB limpia. Todas las specs usan
  `tests/e2e/helpers/auth.ts`.

## Fase actual — Remediación P0 del núcleo operativo (ADR-035)

Una auditoría (2026-11-12) encontró cuatro problemas P0 en el flujo de viajes y
solicitudes. Quedaron corregidos:

- **Cancelación y excepciones:**
  - un viaje se puede cancelar desde cualquier estado previo a la entrega, con motivo
    obligatorio (después de cargar, solo los mandos pueden cancelar);
  - nuevo estado `DELIVERY_FAILED` con reintento o retorno (`→ IN_TRANSIT`);
  - la espera en origen es opcional;
  - se puede reasignar hasta `DRIVER_CONFIRMED`.
- **Solicitudes:**
  - operaciones puede pedir información o rechazar;
  - el cliente puede responder, enviar un borrador o cancelar;
  - el motivo visible al cliente vive en `ServiceRequest.statusReason`;
  - las acciones están en `src/lib/server/request-actions.ts`.
- **Mensajes en vez de fallos silenciosos:** `ActionResult` + `ActionForm`. Asignar,
  avanzar, registrar, aprobar o rechazar evidencia y convertir solicitudes explican la
  causa exacta de cada bloqueo.
- **Concurrencia:**
  - bloqueo optimista (`updateMany` con el estado leído) en las transiciones online y
    offline, en la evidencia y en las solicitudes;
  - `SELECT … FOR UPDATE` en la asignación, para evitar doble reserva.
- **Bypass cerrado:** aceptar o anular una recomendación de conductor ya no escribe
  `trip.driverId` sin guardas.
- **Migración aditiva** `20261112120000_trip_exceptions_and_request_reasons`: agrega el
  valor de enum y dos columnas que admiten nulos.

Pendiente de la auditoría (P1/P2):

- RLS o claves foráneas compuestas por tenant;
- enlace de cumplimiento y mantenimiento por UUID;
- estado de activos como enum;
- ventana de conflicto basada en la duración y los horarios del conductor;
- moneda en finanzas;
- partir `actions.ts`;
- tests de integración con base de datos;
- limpieza de la documentación.

## Fase previa — Cierre de código (2026-07-23)

## Fase actual — Cierre de código listo para producción

Sobre la base production-ready se construyó la capa logística de Panamá
(FASE 0–7 completas): cumplimiento documental, contenedores
(demurrage/detention), combustible y mercancías peligrosas, dashboards por
rol, rentabilidad y salud de conectores. Post-piloto se cerró la capa
audit-and-support: excepciones aprobadas de cumplimiento/mantenimiento,
reportes PDF de cumplimiento y finanzas con branding del tenant, modo soporte
auditado con banner visible y E2E de todos los módulos Panamá.

Toda la lógica de elegibilidad/alertas/cargos/rentabilidad es **determinista**
(sin IA); las integraciones externas quedan declaradas como `Disabled*`
(preparadas, no simuladas). Ver `HANDOFF_PANAMA.md` para el informe completo.

Baseline: **303 unit tests**, typecheck ✅, lint 0 warnings ✅, build ✅,
E2E Panamá 10/10 verde, resto del suite E2E estabilizado contra rate-limit
MFA (globalSetup + retries). El trabajo restante son bloqueantes externos de
infraestructura (managed Postgres, S3, SMTP con dominio verificado, vault de
secretos, backups, sink de logs) — no de código.

### Módulos Panamá (nuevos)

- **Cumplimiento:** ComplianceDocument/Rule, vencimientos, semáforo advisory,
  `/t/[slug]/compliance`.
- **Contenedores:** ciclo de 26 estados, free-time/demurrage/detention,
  `/t/[slug]/containers`.
- **Combustible/Hazmat:** readiness desde documentos, aprobación humana,
  `/t/[slug]/hazmat`.
- **Rentabilidad:** margen por viaje/cliente/ruta, `/t/[slug]/finance`.
- **Salud de conectores:** en `/t/[slug]/admin/integrations`.
- **Dashboard cross-módulo** en el Resumen; **"qué sigue"** en el portal.

## Base previa — Production Readiness

Verificación automática de correo al alta de tenants y usuarios, CI/CD,
`.env.example`, guía de despliegue, limpieza de lint.

## Implementado (fase actual — Email Verification y Production Readiness)

- **Verificacion de correo**:
  - Nuevos campos `emailVerifyToken` (String, unique) y `emailVerifyTokenExpiresAt` (DateTime) en el modelo `User`.
  - `email-verification.ts`: `generateEmailVerifyToken()`, `sendVerificationEmail()`, `verifyEmailToken()` (idempotente para tolerar React Strict Mode double-render).
  - Pagina `/verificar-email/[token]` — server-rendered, mensajes en español, instrucciones de MFA post-verificacion.
  - TTL 48h.
- **Plantillas de correo profesionales** (`email-templates.ts`):
  - `welcomeTenantOwnerEmail()` — bienvenida al owner con verificacion + contraseña temporal + instrucciones MFA.
  - `welcomeUserEmail()` — bienvenida a nuevo miembro (invitado por, rol, contraseña temporal).
  - `emailVerificationEmail()` — reenvio de verificacion.
  - `invitationEmail()` — invitacion con enlace y expiracion.
  - HTML inline CSS, header `NCI Logistics Control Tower`, boton CTA `#2563eb`, aviso de expiracion.
- **Envio automatizado**:
  - `createTenantFullAction` genera token y envia welcome al owner.
  - `createTenantUserAction` genera token y envia welcome al usuario.
  - `createInvitation` usa la plantilla profesional.
- **SMTP con auth para produccion**: `mail.ts` acepta `MAIL_USER`, `MAIL_PASSWORD`, `MAIL_SECURE` para SES/SendGrid/Postmark/Resend.
- **`.env.example` completo**: documenta 40+ variables agrupadas por categoria.
- **CI/CD**:
  - `.github/workflows/ci.yml` — lint + typecheck + tests + security check + build en Postgres 17.
  - `.github/workflows/e2e.yml` — Playwright E2E con Postgres/MinIO/Mailpit.
- **Guia de despliegue** (`docs/DEPLOYMENT.md`): arquitectura de referencia, checklist de secretos, pasos de DB/S3/SMTP/ClamAV, headers HTTP, rate-limit distribuido, observabilidad, backups, checklist de seguridad post-deploy.
- **Lint clean**: eslint config ahora respeta `_` como convencion de "unused intencional". 0 warnings, 0 errores.
- **ADR-033**: documenta el flujo de verificacion de correo y la decision de idempotencia.

## Implementado (fase previa — Operaciones IA)

- **Proveedores de ruta**: 4 proveedores (disabled/simulated/google/waze-stub) con factory pattern. Google sanitiza API key.
- **Motor de recomendacion**: 12 criterios de puntuacion, descalificacion, nivel de riesgo, aislamiento multi-tenant.
- **Horarios de conductores**: horario semanal + excepciones (vacaciones, dia libre, incapacidad, turno extra).
- **Modelo de datos**: 6 modelos nuevos (TripStop, TripRouteEstimate, TripStopEstimate, DriverWorkSchedule, DriverAvailabilityException, DriverAssignmentRecommendation).
- **UI**: secciones de estimacion y recomendacion en tarjeta de viaje, pagina de horarios, dashboard de insights operativos, nav "Operaciones IA".
- **Server actions**: 8 acciones con requireTenantRole + audit + revalidatePath. Override requiere razon.
- **Documentacion**: ADR-026/027/028.

## Implementado (fase previa — Observabilidad)

- Request ID, logger estructurado JSON, error handling con `AppError`, health checks (PG/Prisma/MinIO/ClamAV/Mailpit), 19 metricas, alertas con dedup, job runner observado, PWA telemetry con allowlist, dashboard `/platform/system-status`.
- ADR-021, ADR-022.

## Base preservada

- Next.js App Router con TypeScript estricto.
- Docker (PostgreSQL 5433, MinIO, Mailpit, ClamAV 3310) saludable.
- Autenticacion Argon2id + sesiones opacas SHA-256 + cookies httpOnly SameSite Lax.
- MFA TOTP con AES-256-GCM, sesiones parciales, enforcement por rol.
- Flujo operativo completo cliente → operaciones → conductor → evidencia → POD → cierre.
- Cola offline del conductor con idempotencia server-side.
- Firma real embebida en el POD PDF.
- Pipeline de cuarentena de archivos con ClamAV.
- PWA instalable con fotos offline y sync engine.
- Aislamiento multitenant server-side (guards y filtros por `tenantId`).
- Recuperacion de contrasena con Mailpit.
- Gestion de sesiones activas.
- Backups cifrados AES-256-GCM con DR drill verificado.

## Conteos

- Unit tests: 170 (Vitest).
- E2E tests: 87 (Playwright).
- Security checks: 55.
- Prisma migrations: 17 (agregada `20260715060000_add_email_verification_fields`).
- ADRs: 33 (ADR-001 a ADR-033).

## Riesgos residuales documentados

- **MFA-VULN-008** (backlog): WebAuthn/FIDO2 como opcion adicional de segundo factor.
- Perdida de dispositivo autenticador + codigos de recuperacion agotados requiere intervencion manual.
- Perdida de `BACKUP_ENCRYPTION_KEY` impide restaurar backups existentes.
- Dispositivo compartido del conductor — mitigado con logout guard, gestion de sesiones.
- `X-Forwarded-For` sin sanitizar detras de proxy no confiable.
- 2 advisories transitivas restantes (`effect` via Prisma CLI, `postcss` via Next+geist) — NOT_REACHABLE en runtime.

## Faltantes para el go-live (infraestructura)

Todos son decisiones de despliegue, no de codigo. Ver [`DEPLOYMENT.md`](DEPLOYMENT.md).

- Remote Git y CI conectado.
- PostgreSQL managed (RDS/Cloud SQL/Supabase/Neon).
- Bucket S3 con acceso privado y CORS.
- Proveedor SMTP transaccional con dominio verificado.
- Dominio + TLS.
- Vault de secretos (SSM/Doppler/Vault).
- Backups automatizados programados.
- Sink de logs.

## Ultima verificacion

Ver [`VERIFICATION_LATEST.md`](VERIFICATION_LATEST.md).
