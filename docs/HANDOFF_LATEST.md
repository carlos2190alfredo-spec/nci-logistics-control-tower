# HANDOFF LATEST

## 2026-12-29 — Plataforma completa, en Production (PR #67, `577fe9e`)

- Con aprobación del dueño: respaldo de Neon verificado, migración aplicada y fusión con la CI en verde. No quedan migraciones pendientes.
- Sin probar: ningún recorrido con sesión en Production, un teléfono real (entrega sin señal y cámara) ni el correo saliente.
- `pnpm db:precheck` fallaba antes de migrar porque buscaba las columnas nuevas; se corrigió después (rama `fix/precheck-columnas-nuevas`).
- Entrega sin señal: «Mis viajes» debe estar abierta cuando se pierde la señal; envía solo con la aplicación abierta; la firma queda sin cifrar en el teléfono hasta enviarse; entrar como otra persona borra las fotos sin enviar.
- Otros límites: cancelar un viaje deja abierto su contenedor; el reintento de una entrega fallida no se vuelve a revisar; las fotos de contenedor y carga peligrosa (máximo 12 por registro) no se borran y el cliente no las ve; si el mantenimiento diario deja de ejecutarse no se levanta ninguna alerta; corregir el correo de un propietario no borra lo que esa persona creó.
- Sin decidir: cuentas por cobrar; si la ficha de un vehículo debe decir «Bloqueado» cuando mantenimiento lo frena (hoy dice «Disponible»); nombres para «Slug», «Feedback», «Tax ID», los plurales «(s)» y los códigos de Tipos de servicio.
- Menores sin corregir: mensajes técnicos o en inglés en «Estado del sistema»; fecha en formato técnico en la alerta de respaldo; algunos nombres de demostración sin tilde; una segunda pestaña tarda en enterarse de una entrega enviada; el formulario de incidencia vacío crea una con los valores por defecto (sin confirmar si es intencional).

## 2026-12-28 — PR #65 fusionado y en Production (ADR-086)

- Respaldo verificado de Neon, `pnpm db:precheck`, `pnpm db:deploy` (tres migraciones, «Tablas sin RLS: 0») y fusión
  (`263f89c`), con aprobación del dueño.
- Falta probarlo en Production con sesión. Siguen del dueño: textos legales, reglas de documentos y el botón de
  demostración en la nube.

## 2026-12-28 — Producto completo sin servicios externos (rama `feat/producto-completo`)

- ADR-086. Antes de fusionar: respaldo de Neon, `pnpm db:precheck` y `pnpm db:deploy` (tres migraciones:
  `20261227020000`, `20261227030000`, `20261227040000`). Con aprobación del dueño.
- Probado en local; no en la nube ni con teléfono y cámara reales.
- Del dueño: escribir los textos legales, cargar las reglas de documentos, y decidir si el botón de demostración debe
  existir en la nube (crea cuentas con contraseña compartida).
- Al desplegar, las incidencias antiguas abiertas aparecerán vencidas y los correos nuevos seguirán apagados.

## 2026-12-27 — #63 y #62 en Production

- Fusionado (`bbefe54`) y migrado en Neon con respaldo previo. No quedan migraciones pendientes.
- Falta recorrer Production con sesión iniciada: la hace el dueño (MFA), porque el agente no escribe contraseñas.

## 2026-12-27 — Pantallas que faltaban (rama `feat/pendientes-producto`)

- Dieciséis funciones (ADR-085). Contiene los commits de `fix/blindaje-datos` (#62): al fusionarlo entra también ese, así que **primero respaldo, `pnpm db:precheck` y `pnpm db:deploy`** en Neon.
- Probado en local; no en la nube ni con teléfono y cámara reales.
- Sin decidir: correos automáticos al cliente y al conductor (hoy no se envían al confirmar, rechazar, pedir información ni asignar).
- Sin pantalla por depender del dueño, de un abogado o de un gasto: reglas regulatorias (`ComplianceRule`), páginas de privacidad y términos, respaldo diario y alertas, correo real.

## 2026-12-26 — Blindaje entre empresas (rama `fix/blindaje-datos`)

- Resto de DB-08 y DB-10. Migraciones `20261227000000_same_tenant_links_and_trip_indexes` y `20261227010000_fleet_status_known`, **sin aplicar en Neon**.
- El alta de documentos de cumplimiento rechaza códigos o placas que no existen en la flota.
- Antes de aplicarla: respaldo y `pnpm db:precheck` (solo lectura). Con una sola fila cruzada falla entera y no cambia nada.
- De la auditoría ya solo queda FIN-04 (confirmar cómo se cuentan los días).

## 2026-12-26 — Restos de la auditoría (rama `fix/pendientes-auditoria`)

- El dueño aprobó fusionar #60 y #61 con las pruebas en verde. #60 entró en `d73844f` y Production respondió 200. Sin probar con sesión.
- FIN-08, UI-11, COD-14, DB-15 (excepciones), FIN-05 (botón «Pasar al viaje») y DB-09 (`test:db` en la CI). Sin migración ni variables.
- El dueño decidió dejar como están COD-21, AUTZ-05 y COD-10; solo queda FIN-04 (confirmar la regla de días).
- Revisión del código: no queda ningún hallazgo P0 o P1 abierto.
- Sin hacer porque piden migración: DB-08 y el índice de DB-10. SEG-07: desactivar MFA aunque el rol lo exija se dejó igual (es la forma de cambiar de teléfono).

## 2026-12-26 — Detalles menores del ensayo (rama `fix/detalles-ensayo`)

- Corrige los menores de la entrada siguiente, con la aprobación del dueño. Sin migración.
- Se dejó igual: «En origen» sigue preseleccionando «Espera en origen» (la guía lo explica).
- Los avisos de WhatsApp ya guardados y los datos de ejemplo se siguen mostrando como «WhatsApp simulado».
- No se comprobó en pantalla en local; la computadora estaba muy cargada. Las pruebas las corre la CI del PR.

## 2026-12-26 — Ensayo local de la demostración (`main` `30e88c7`)

- El guion se completa; guía ajustada. Ningún fallo grave.
- La foto y la firma solo aparecen desde «Entrega en curso»; entre el paso 5 y el 6 hay unas seis confirmaciones y «En origen» preselecciona «Espera en origen». La guía ya lo explica.
- Menores, sin corregir: la cola sin señal muestra un código interno; Actividad dice «Incidencia offline» aunque hubiera señal y «WhatsApp simulado»; el aviso de «sin viajes» sugiere al administrador acciones que no tiene; las listas de Asignar cortan valores a 1440 px; textos como «1 servicios», «1 solicitudes», «Envia», «apareceran» y «Max usuarios»; en Starter, Ctrl+K lista Contenedores y Hazmat sin candado.
- Corregir los menores necesita un PR de código; no se ha decidido.

## 2026-12-26 — PR #58 en Production (dato de la sesión principal)

- #58 fusionado (`30e88c7`) con las cinco comprobaciones en verde, después de respaldar Neon y aplicar `20261226000000_plan_features`. Sustituye el «PR sin fusionar» y «aplicarla antes de desplegar» de la entrada de ADR-084.
- Las 2 empresas que ya existían conservan todas las funciones aunque se les cambie de plan. Para enseñar los límites de un plan hace falta una empresa nueva que no sea de demostración.
- Pendiente: probar Production con sesión iniciada (dueño) y decidir si se siembran los datos de demostración en la nube (no se ha hecho).

## 2026-12-26 — PR #57 en Production (dato de la sesión principal)

- #57 fusionado (`27d36ec`) con las cinco comprobaciones en verde, sin migración.
- Vercel en verde; `/login`, liveness y `health?scope=core` en 200. **Sin prueba con sesión en Production.**

## 2026-12-26 — Funciones según el plan (rama `claude/planes-autz06`, ADR-084)

- PR sin fusionar: lo fusiona la sesión principal con aprobación del dueño. El PR #57, del que partió, ya está en `main` (`27d36ec`). Sin variables ni costos; no se tocó la nube.
- **Migración `20261226000000_plan_features` (solo datos): aplicarla en Neon antes de desplegar.** Sin ella, una empresa actual en Starter pierde funciones. Aplicarla necesita aprobación del dueño.
- **Para una función nueva que dependa del plan:** añadirla en `src/lib/server/plan-features.ts` y comprobarla en servidor y pantalla. No leer las filas `TenantFeature` de funciones: ya no se consultan.
- Excepciones: empresa de demostración o fila `grant.<función>`. No se quitan al cambiar de plan.
- Una empresa creada después de la migración queda con las reglas de su plan.
- Quedan sin uso las copias `TenantFeature` antiguas y la columna `branding_enabled`.

## 2026-12-25 — PR #55 y #56 en Production (sesión principal, con aprobación del dueño)

- Respaldo de Neon verificado; aplicadas `20261225200000_billing_line_from_rate_card` y `20261225210000_footer_text_accent`.
- #55 fusionado (`0d30829`) y #56 (`b953e0d`). Vercel en verde; `/login`, liveness y `health?scope=core` responden 200.
- `pnpm billing:backfill` en modo lista: 0 marcas (no había nada que aplicar).
- **Sin probar con sesión iniciada en Production.**
- Lo anterior sustituye los «PR sin fusionar» y «migrar antes de fusionar» de las entradas de abajo sobre #55 y #56.

## 2026-12-25 — Matriz de permisos única (rama `claude/permisos-autz07-c23b28`, ADR-083)

- PR sin fusionar: lo fusiona la sesión principal con aprobación del dueño. Sin migración, sin variables, sin costos, sin tocar la nube.
- **Para cambiar un permiso:** editar la fila en `src/lib/domain/tenant-permissions.ts` y la fila de la prueba que falle (`access-matrix.test.ts`, `role-rules.test.ts`, `tenant-nav.test.ts`, `trip-operations-card.test.ts`). No escribir listas de roles: `role-lists.test.ts` falla.
- Una pantalla o acción nueva: pedir `requireTenantPermission` (en API, `getApiTenantPermission`), usar el mismo permiso para mostrar su botón o enlace y añadir su fila a `access-matrix.test.ts` (esa tabla no detecta sola lo que falta).
- El gerente de operaciones conserva «Entregado → Evidencia pendiente»: marca que falta la evidencia, no la registra.
- **Siguiente encargo (AUTZ-06, funciones por plan):** toca el mismo menú (`tenant-nav.tsx`, `tenant-admin-nav.tsx`) y las mismas páginas. El permiso dice quién; el plan debe filtrar aparte.

## 2026-12-25 — Arreglos del ensayo para la demostración (rama `claude/arreglos-demo`)

- PR sin fusionar: lo fusiona la sesión principal con aprobación del dueño. Sin variables ni costos; no se tocó la nube.
- **Al fusionar:** hay una migración aditiva, `20261225210000_footer_text_accent` (valor por defecto y filas con el texto por defecto exacto). Aplicarla en Neon necesita aprobación del dueño. El código funciona con o sin ella. Va fechada después de la del PR #55.
- El PR #55 también edita `prisma/schema.prisma` y los documentos de cierre: al unir, conservar las dos entradas.
- Regla nueva: una acción o entidad de auditoría necesita su nombre en `src/lib/ui/audit-labels.ts`.
- Pendiente de decisión del dueño: guardar o no contacto e instrucciones del sitio en la copia sin señal del conductor (hoy no, ADR-071).

## 2026-12-25 — Un solo cobro para facturación y rentabilidad (rama `claude/unir-cobros-fin13`, ADR-081)

- PR #55 con la CI en verde, **sin fusionar**: falta revisión y aprobación del dueño.
- Límite conocido: el tablero carga todos los viajes pendientes que tienen líneas de ingreso para sumar sus totales.
- **Con migración aditiva** (`20261225200000_billing_line_from_rate_card`). **Migrar Neon antes de fusionar**; pasos en `docs/MERGE_PLAN_ADR081.md`. Nada ejecutado en la nube.
- Después de fusionar, con aprobación del dueño: `pnpm billing:backfill` (solo lista) y, visto el resultado, `--apply`.
- La regla del cobro está en `tripCharge` e `isBillableIncome` (`src/lib/finance/billing.ts`); el filtro equivalente para la base es `BILLABLE_INCOME_WHERE` (`billing-data.ts`). Quien cambie una, cambia las dos.
- Código nuevo que cree o anule ingresos de un viaje: bloquear la fila del viaje y comprobar la marca en la misma transacción.
- Cambia lo que se ve: una línea de ingreso «no facturable» o de «Impuesto» ya no suma en Ingresos; los CSV tienen columnas nuevas (facturación: «Tarifa base», «Recargos»; rentabilidad: «Cobro», «Por facturar»).

---
## 2026-12-25 — Ensayo de la demostración en local (rama `claude/ensayo-demo-local`)

- Sin migración, sin variables, sin costos, sin tocar la nube. PR sin fusionar: lo fusiona la sesión principal con aprobación del dueño.
- Lista nueva del conductor que dependa de IndexedDB: releer cuando cambie `photoSync.lastResult` del `useOfflineContext`, o no verá lo que sube en segundo plano.
- El PR #53 ya está fusionado y unido en esta rama (solo chocaban los documentos).
- Pendiente de decisión del dueño, sin tocar:
  - Con Cumplimiento apagado, los viajes muestran «Cumplimiento: Información incompleta».
  - La entrada «Portal cliente» del equipo lleva al Resumen: el portal solo se enseña con una cuenta de cliente.
  - La entrega exige el archivo aunque ya haya fotos capturadas; tras enviar, el formulario sigue visible.
  - La asignación muestra solo códigos; la app del conductor no muestra instrucciones ni contacto del sitio.
  - Las empresas ya creadas conservan el pie «Tecnologia…» sin tilde (el valor por defecto de la columna necesita migración; las nuevas y el seed ya salen bien).
  - En administración quedan códigos técnicos de acciones y entidades de auditoría, y la palabra «tenant»; en plataforma, «TRIAL» y códigos de servicios.

---

## 2026-12-25 — Tres pendientes técnicos (rama `claude/cierre-pendientes-s1`)

- Sin migración, sin variables, sin costos, sin tocar la nube. Fusionado como PR #53 (`2db844c`); no había nada que ejecutar al fusionar.
- Cumplimiento: la regla del estado efectivo está dos veces (TypeScript y SQL en `getComplianceTotals`). Quien la cambie, cambia las dos; `tests/db/compliance-totals.db.test.ts` las compara.
- Ya no hace falta exportar `DATABASE_URL` para las pruebas de navegador.
- Visto de paso, sin tocar: `next dev` añade un bloque a `AGENTS.md` en cada arranque (hay que descartarlo antes de commitear).

---

## 2026-12-25 — Menú único, búsqueda y barra móvil del portal, y `.env.example` (rama `claude/demo-navegacion-portal`)

- Sin migración, sin variables, sin costos, sin tocar la nube. PR sin fusionar: lo fusiona la sesión principal con aprobación del dueño. Al fusionar no hay nada que ejecutar.
- **ADR-080.** Pantalla nueva de administración: añadir su entrada en `tenant-admin-nav.tsx` con los mismos roles que su `requireTenantRole`; `tenant-nav.test.ts` compara ambas. Las páginas usan `TenantShell`.
- Búsqueda del portal: toda lista nueva del cliente debe salir de `portalListFilters` (empresa y cliente desde la membresía).
- `.env.example` trae una clave MFA de demostración pública que la app rechaza fuera de `APP_ENV=local`. En la nube se sigue generando una propia; quien tenga un `.env.local` propio no cambia nada.
- Para la E2E local hay que exportar `DATABASE_URL`: `global-setup.ts` no lee `.env.local` (ya pasaba; anotado en `BACKLOG.md`).
- Con `next dev` en 390 px, el botón flotante de Next tapa «Inicio» de la barra inferior; en el build no existe. La suite completa se corre con `E2E_SERVER=start`.

---

## 2026-12-24 — Auditoría en la misma transacción, purga de `mfa_challenges` y prueba intermitente (rama `claude/pendientes-tecnicos`)

- Sin migración, sin variables, sin costos, sin tocar la nube. PR sin fusionar: lo fusiona la sesión principal con aprobación del dueño.
- **ADR-079.** Acción nueva que cambie datos: `audit(entrada, tx)` dentro de su `$transaction`, usando solo `tx` ahí dentro. `src/lib/server/audit-transaction.test.ts` falla si no.
- Cambia el comportamiento ante fallos: si `audit_logs` no se puede escribir, no se puede cambiar nada ni iniciar sesión. Los cortes propios (cerrar sesión, retirar consentimientos…) sí se aplican.
- Pruebas que simulan `@/lib/server/audit`: el módulo falso necesita también `auditAccessCut` si el código bajo prueba lo usa, y la base falsa necesita `$transaction`.
- El mantenimiento diario devuelve ahora también `prune.mfaChallenges`.
- `ATTACHMENT-E2E-004`: el servidor Node cierra las conexiones inactivas a los ~6 s y Playwright las reutiliza; reproducido fuera de la app y corregido con `maxRetries: 1`.
- Visto de paso, sin tocar: `.env.example` copiado tal cual deja `STORAGE_REGION` y `ALLOWED_ORIGINS` en `""`; falla el seed y los envíos del conductor responden 403. Para la suite E2E local, borrar las líneas `VARIABLE=""` del `.env.local` (anotado en `BACKLOG.md`).

---

## 2026-12-24 — El seed respeta las entregas hechas en ensayos (rama `claude/seed-respeta-entregas`)

- Sin migración, sin variables, sin costos. PR #50 fusionado (`879588d`).
- Un viaje demo con entrega registrada por una persona conserva su estado al volver a sembrar (`keepsDemoTripStatus` en `scripts/lib/demo-evidence.ts`). Lo demás sigue igual: la entrega pendiente del propio seed y los viajes cerrados se reponen.
- Antes de sembrar la nube hay que usar esta versión del seed (ya está en `main`).
- Nube: solo se hizo una revisión de lectura, con aprobación del dueño. No se ha sembrado.

---

## 2026-12-24 — Confirmar identidad antes de acciones delicadas (ADR-078, SEG-08), rama `feat/seg-08-revalidacion`

- PR #49 fusionado (`25abf66`). **Sin migración, sin variables, sin costos, sin tocar la nube.** Al fusionar no hay nada que ejecutar.
- Tras desplegar, las sesiones ya abiertas no tienen constancia: la primera acción delicada pedirá confirmar una vez.
- Acción delicada nueva: llamar a `requireRecentIdentity()` después de autorizar y añadirla a `src/lib/server/recent-identity.test.ts` (CI) y a `tests/db/recent-identity.db.test.ts`.
- Pruebas E2E: recién hecho el `login` no sale la ventana; para verla se envejecen las filas de `mfa_challenges` (`tests/e2e/recent-identity.spec.ts`).
- Pruebas de BD que simulan `@/lib/server/auth` entero deben simular también `@/lib/server/recent-identity`.
- Decidido por el dueño (2026-12-24): **no** se pide al aprobar excepciones de cumplimiento ni en las acciones de plataforma sobre empresas. No volver a proponerlo.

---

## 2026-12-24 — Datos de demostración para la entrega completa (rama `claude/demo-entrega-completa`)

- Sin migración, sin variables nuevas, sin costos, sin tocar la nube. PR #48 fusionado (`b022cad`).
- `scripts/lib/demo-evidence.ts` genera la foto y la firma; la foto pasa por la validación, cuarentena, revisión y publicación de la app, siempre filtrada por empresa. Sin antivirus, solo esa imagen se libera reconstruida (ADR-054).
- El seed ahora necesita el almacén (en CI se movió `storage:init` antes del seed). Contra una nube exporte también `MINIO_*` y `STORAGE_REGION`.
- Repetir el seed no duplica nada ni deshace una entrega aprobada o rechazada. Para ensayar de nuevo: `pnpm db:reset`.
- Recorrido en `docs/DEMO_DATA_GUIDE.md`.
- Pendiente del dueño: decidir si se siembra la base de demostración en la nube (no se hizo).

---

## 2026-12-23 — Código TOTP de un solo uso (ADR-076), rama `feat/totp-un-solo-uso`

- **Actualización 2026-12-24 (dato de la sesión principal):** PR #46 fusionado y desplegado, con su migración aplicada en Neon. Lo que sigue es como se entregó.
- Migración aditiva `20261223180000_totp_single_use` (una columna), aplicada solo en bases locales. Sin variables, servicios ni costos; nada tocado en la nube. PR sin fusionar: lo decide el dueño.
- **Orden de despliegue:** respaldar, migrar con `nci_app` por la conexión directa y después fusionar (`docs/MERGE_PLAN_ADR076.md`). Con el código nuevo y sin la columna **falla el acceso de todas las cuentas**.
- Quien toque pruebas E2E: antes de escribir un código usar `totpCodeFor(correo)` de `tests/e2e/helpers/auth.ts`.
- En local, el puerto 3000 lo usaba otro proyecto: la E2E esperó a que quedara libre.

---

## 2026-12-24 — Listados paginados y pruebas E2E estables (rama `feat/paginar-listados-e2e-estables`)

- Sin migración, sin variables, sin tocar la nube. PR #47 fusionado (`9ec435d`).
- Listados de contenedores, carga peligrosa y cumplimiento: 20 por página (`?page=N`), contadores sobre toda la empresa, sin el aviso de tope de 1 000. Adenda en ADR-069.
- Causas de las intermitencias, todas en las pruebas: (1) la firma se dibujaba bajo la cabecera fija; (2) `expect.poll` de 5 s con la subida aún en curso; (3) service worker consultado antes de registrarse; (4) auditoría leída antes de escribirse.
- Para demostrarlo se forzó cada condición (retraso en la base local, en la petición y en el registro, y el lienzo bajo la cabecera): las pruebas anteriores fallan y las corregidas pasan.
- El `.env.local` de una copia de trabajo para `next start` necesita `APP_ENV=local`; en otro puerto, también `NEXT_PUBLIC_APP_URL` y `ALLOWED_ORIGINS`.

---

## 2026-12-23 — Foto obligatoria para aprobar y mensajes del conductor revisados (ADR-077)

- Rama `claude/pod-foto-liberada-mensaje-incidente` desde `origin/main` `49697fa`. PR #45 fusionado (`26e3e16`). Sin migración, sin variables, sin costos, sin tocar la nube.
- Al fusionar: nada que ejecutar. Los mensajes ya publicados no cambian; los incidentes tardíos sin publicar (ADR-072) aparecen en «Por revisar».
- La entrega «Evidencia enviada» sembrada ya trae foto desde el PR #48; una base sembrada antes sigue sin ella hasta volver a sembrar.
- Para revisar: propietario, administrador, operaciones y despacho. Seguridad no revisa.
- Otras ramas abiertas también editan estos cuatro documentos: al fusionar la segunda se conservan ambas entradas.

---

## 2026-12-23 — Cierre del día

Datos de la sesión principal; los de la nube no se verificaron al escribir este documento.

- Fusionados: #33, #35 a #41, #38 (`bd3c67e`) y #34 (`49697fa`). Sin PR de código abiertos.
- Neon: respaldos verificados `scheduled-2026-12-23_23-44-04` y `scheduled-2026-12-24_00-09-41`; migraciones `20261223060000_passkeys` y `20261223045502_live_location` aplicadas con `nci_app`; tablas con ese dueño, 0 sin RLS, 0 migraciones fallidas.
- Production: Vercel `success`; `/login`, liveness y `health?scope=core` en 200.
- Comprobantes sin firma: 0 aprobaciones en la ventana; no hay que regenerar.
- El dueño probó la huella con su cuenta en Production y confirmó que funcionó (dato de la sesión principal; sin detalle de aparato ni navegador).
- Sin probar: la pantalla del conductor con sesión y en un teléfono real.

### Lo que queda

Del dueño:
- Fijar el dominio antes de que la gente registre llaves: las registradas quedan atadas al actual.
- Abrir «Mis viajes» como conductor en un teléfono real. Si quiere ubicación en vivo: piloto con Traccar Client y decidir si el despachador la ve, los 7 días y el tope para viajes olvidados (ADR-073).
- Revisión legal de los consentimientos (ubicación incluida; sin ella `live_position` no se enciende) y de la IA externa (D7).
- Alertas, sink de logs y dominio propio; guardar `BACKUP_ENCRYPTION_KEY` fuera de la Mac.
- Cargar reglas regulatorias (`ComplianceRule`) y registrar odómetros.
- Demostración: nombre de la empresa y correo del propietario; borrar el viaje TR-0011 y la tarifa de 100.00 USD del recorrido del 2026-12-05 en la base de demostración (`BACKLOG.md` la llama staging).

Pendientes anotados entonces en `BACKLOG.md` (actualización 2026-12-24: ya están hechos SEG-07, SEG-08, COD-09, la revisión del mensaje del conductor, la paginación, `service-workflow.spec.ts` y el aviso de servicio vencido; la lista vigente es `BACKLOG.md`):
- Seguridad: un código del autenticador se puede reutilizar mientras está vigente (SEG-07); revalidación en acciones sensibles (SEG-08); matriz de permisos única (AUTZ-07); funciones de plan sin aplicar (AUTZ-06).
- Operación: exigir una foto liberada al aprobar evidencia (COD-09); aprobar el mensaje del conductor antes de que lo vea el cliente; aviso o bloqueo al vencer el servicio de un equipo.
- Datos y producto: estado de activos como enum y documentos por UUID; facturación con rentabilidad (FIN-13); menú y portal del cliente; integraciones reales y WhatsApp.
- Técnico: listados sin paginar; `service-workflow.spec.ts` intermitente; `@smithy/core` obsoleta; firma en el PDF; partir `actions.ts`.

`BACKLOG.md` tiene líneas viejas (respaldo diario por activar, plan de Supabase, reasignación y ubicación «para después») que este PR no edita.

---

## 2026-12-23 — Ubicación en vivo del conductor en PR en borrador (ADR-073)

- Rama `feat/ubicacion-en-vivo` desde `6de6aa8`. Migración `20261223045502_live_location` (tres tablas nuevas), aplicada solo en una base local propia. Sin servicios, claves ni costos; nada tocado en la nube.
- **Orden de despliegue:** respaldar, aplicar la migración y después fusionar. La app del conductor consulta esas tablas aunque el módulo esté apagado.
- No se puede encender sin `LIVE_LOCATION_LEGAL_REVIEW="2026-12-live-v1"`, que solo se pone cuando un abogado apruebe el texto.
- Pendiente del dueño (propuestas en ADR-073): piloto de Traccar en teléfonos reales; si el despachador la ve; 7 días y tope para viajes olvidados; revisión legal; migrar y fusionar apagado.
- La revisión independiente encontró que «Pausar» no detenía a Traccar, que el código del teléfono sobrevivía al cierre de sesión y que retirar podía dejar puntos; corregido con pruebas.

---

## 2026-12-23 — Huella o llave de acceso en PR en borrador (ADR-074)

- Rama `feat/llaves-webauthn` desde `6de6aa8`, independiente de la de ubicación en vivo. Migración `20261223060000_passkeys` (dos tablas nuevas), aplicada solo en una base local propia. Dos paquetes nuevos (`@simplewebauthn`, MIT); sin servicios ni costos.
- **Orden de despliegue:** respaldar, aplicar la migración y después fusionar: la pantalla de verificación de MFA consulta las llaves.
- Si este PR y el de ubicación en vivo se fusionan, el segundo tendrá conflictos sencillos en `schema.prisma`, `account-claim.ts`, `cron-maintenance.ts` y estos documentos (se conservan ambas partes).
- Pendiente del dueño (ADR-074): probar con su huella en el dominio real; fijar el dominio antes de que la gente registre llaves.
- **Con ADR-075:** En Neon (ADR-075) esta migración se aplica con el rol `nci_app` por la conexión directa (sin `-pooler`); con otro rol falla (ensayado en local, no contra Neon). Pasos, comprobación y vuelta atrás: `docs/MERGE_PLAN_PR34_PR38.md`.

---

## 2026-12-23 — Cambio de unidad o conductor en ruta (ADR-072) — rama `claude/reasignar-en-ruta`

- Cierra COD-22 con las decisiones del dueño (2026-12-23). Sin migración, sin variables, sin tocar la nube. PR sin fusionar.
- La rama partía de `claude/viajes-activos-paginados`; ese PR (#35) ya está fusionado (`170115a`) y `main` está al día en la rama.
- `assignTripAction` comparte ahora las guardas con el cambio en ruta (`lib/server/dispatch-gates.ts`). Si la rama `claude/pendientes-cierre` toca la asignación, el conflicto se resuelve ahí.
- El dueño decidió aceptar también los incidentes en cola y que avisen a operaciones («Sí, avisar»). El mensaje al cliente de un incidente tardío se guarda sin publicar.

---

## 2026-12-23 — Migración a Neon y R2 (ADR-075)

- Production y Preview apuntan a Neon y R2; detalle, pruebas y vuelta atrás en `docs/NEON_R2_MIGRATION.md`.
- Pendiente del dueño: (Supabase `nci-lct-staging` ya borrado) revisar Fly (antivirus sin responder y posible cobro) y guardar `BACKUP_ENCRYPTION_KEY` fuera del equipo.
- Las migraciones de los PR #34 y #38 deben aplicarse en Neon.

## 2026-12-23 — Guion para regenerar comprobantes sin firma (rama `claude/regenerar-pod`)

- #40 ya fusionado y desplegado (`57075bc`, 14:26:20 UTC). No se ha ejecutado nada contra la nube.
- Pasos, con aprobación del dueño: respaldo; exportar `DATABASE_URL`, `APP_ENV`, `STORAGE_REGION` y `MINIO_*` de Production; `pnpm pod:regenerate` (solo lista); revisar la lista; `pnpm pod:regenerate --apply --confirm-host=<host>`; volver a listar.
- Deja una copia `…-pod.sin-firma.pdf` junto a cada comprobante regenerado y una auditoría `proof.pod.regenerate`.

---

## 2026-12-23 — Seguridad registra incidencias (ADR-070), rama `claude/seguridad-reporta-incidencias`

- Decisión del dueño sobre el PR #33 (ya fusionado en `9bc3e9d` y desplegado, según la sesión principal). Se devuelve solo el registro; atender y resolver siguen sin ser del responsable de seguridad.
- Sin migración, sin tocar la nube. PR sin fusionar. No incluye nada del PR #37.

---

## 2026-12-23 — Comprobante de entrega sin firma (rama `claude/firma-en-pod`)

- Lo introdujo el PR #33 (`9bc3e9d`), que ya está desplegado según la sesión principal.
- El POD se guarda al aprobar: los aprobados mientras tanto siguen sin firma aunque se despliegue el arreglo. La firma sigue guardada en la base, así que se pueden volver a generar; hacerlo toca la nube y lo decide el dueño.
- Buscar en los registros de Vercel el aviso `signature embed failed` dice qué viajes quedaron así.

---

## 2026-12-23 — D9: ver el viaje sin señal (ADR-071), rama `claude/conductor-sin-senal`

- Decidido por el dueño («que vea su viaje», transmitido por la sesión principal). PR aparte del #33, sin fusionar, sin migración y sin tocar la nube.
- `CACHE_VERSION` sube a `nci-lct-v6`. El conductor tiene que abrir «Mis viajes» una vez con señal tras el despliegue.
- Falta probarlo en un teléfono real con la app instalada.
- El #33 y este PR escriben al principio de los mismos documentos: el segundo en fusionarse resuelve ese conflicto.

---

## 2026-12-23 — Viajes activos paginados e ids manipulados (ADR-069) — rama `claude/viajes-activos-paginados`

- Sesión derivada, desde `origin/main` `6de6aa8`. Sin migración, sin variables, sin tocar la nube. PR sin fusionar: lo decide el dueño.
- Cierra los dos pendientes del lote 10: la paginación de viajes activos y el resto de CR-06 en formularios.
- El PR #33 (`9bc3e9d`) ya está en `main` y traído a esta rama con los choques resueltos conservando ambos cambios.
- Sigue pendiente la decisión del dueño sobre reasignar unidad o conductor de un viaje en ruta (COD-22).
- La pantalla Resumen aún lee todos los viajes abiertos.

---

## 2026-12-23 — Pendientes de la auditoría (ADR-070), rama `claude/pendientes-cierre`

- Sin migración, sin tocar la nube. PR sin fusionar: lo aprueba el dueño.
- Las decisiones que quedan están agrupadas al principio de `docs/BACKLOG.md`.
- Otra sesión lleva en paralelo la paginación de viajes activos y los errores de formulario por id, y toca varios de los mismos archivos: el segundo PR que se fusione tendrá que resolver conflictos.

---

## 2026-12-23 — PR #32 (lote 10) fusionado y desplegado

- `main` = `6de6aa8`. Datos de la sesión principal: Vercel success; `/login`, liveness y `health?scope=core` 200; `health` 503 por el antivirus (D2 sin decidir). No se repitió desde esta sesión.

---

## 2026-12-13 — Lote 10 en PR (accesibilidad y detalles)

- Rama `fase5/lote10-accesibilidad` desde `9a15d67`, con `main` (`da8f33a`) ya fusionado. Sin migración. PR #32 sin fusionar; lo fusiona la sesión principal cuando esté en verde. Nada tocado en la nube.
- Pendiente: CR-06 cubre direcciones y descargas, no los ids manipulados en formularios (dan error genérico); la lista de viajes activos no está paginada (600 ms con 500 abiertos, medido en local); no se puede reasignar unidad o conductor de un viaje en ruta (decisión del dueño, COD-22).

---

## 2026-12-13 — PR #31 (lote 9) fusionado

- `main` = `da8f33a`. El dueño aprobó fusionar #31 y #32 (transmitido por la sesión principal, que fusionó el #31). No se comprobó el despliegue desde esta sesión.

---

## 2026-12-13 — Lote 9 (copiloto, integraciones, rutas)

- Rama `fase5/lote9-ia-integraciones` desde `9a15d67`. Sin migración. Fusionado después como PR #31.
- Variables nuevas, ambas opcionales y sin configurar: `AI_EXTERNAL_LEGAL_REVIEW` (vacía = IA externa apagada) y `AI_DAILY_REQUEST_LIMIT`.
- Al desplegar, la sección Integraciones deja de verse. El resumen local funciona aunque `AI_PROVIDER=disabled`, si la empresa tiene el motor IA encendido.
- Lleva los registros del cierre del lote 8. Después sigue el lote 10 (aprobado).

---

## 2026-12-13 — PR #30 (lote 8) fusionado, migrado y desplegado

- `main` = `9a15d67`. La sesión principal respaldó (`backups/2026-12-13_22-42-50`: cifrado, verificado y restaurado en local, 76 tablas), aplicó `20261214000000_tenant_integrity_and_rls` y fusionó, con la respuesta del dueño («Sí, migra y fusiona»).
- **Pendiente del dueño:** probar un acceso con MFA; activar el respaldo diario y las alertas (`docs/OPERATIONS_BACKUP_AND_ALERTS.md`).
- `health?scope=core` responde 200 en Production: ya sirve para el monitor. `health` completo sigue en 503 por el antivirus (D2 sin decidir).
- Este registro y la nota del conteo previo (`e2aaf66`) están en commits locales de `fase5/lote8-operacion`: llevarlos en el PR del próximo lote.
- **No empezar otro lote sin decisión del dueño.**

---

## 2026-12-13 — Lote 8: operación en la nube y defensa en profundidad (ADR-067) — rama `fase5/lote8-operacion`, PR en borrador

- Leer `docs/decisions/ADR-067-cloud-operations-and-defense-in-depth.md`.
- **Para fusionar, en orden:** (1) `pnpm db:precheck` contra la nube: hecho el 2026-12-13, 0 en las 20; (2) respaldo y `pnpm db:deploy` de `20261214000000_tenant_integrity_and_rls`; (3) fusionar; (4) probar un acceso con MFA.
- Duplicados a limpiar: 0 en local y 0 en la nube; importes negativos en la nube: 0.
- Decidido por el dueño: copia externa gratuita (R2), correo + monitor gratuito, firmas antiguas se conservan. Las cuentas, claves y tareas las crea él: `docs/OPERATIONS_BACKUP_AND_ALERTS.md`.
- Variables y tareas nuevas en la nube: ninguna.

---

## 2026-12-13 — PR #29 (lote 7) fusionado y desplegado

- `main` = `ed92e49`; el estado de Vercel de ese commit es «Deployment has completed». Fusionado por la sesión principal con la respuesta del dueño («Sí, cuando pase»).
- Sin migración ni variables nuevas.
- Sin comprobar en Production: `/api/version` (depende de las variables de sistema de Vercel), el aviso de versión nueva entre dos despliegues, la app instalada y el uso sin señal en un teléfono real.
- Sigue pendiente D9 (abrir la app del conductor sin señal).
- Este registro está en un commit local de `fase5/lote7-sin-conexion`: llevarlo en el PR del próximo lote.
- **No empezar otro lote sin decisión del dueño.**

---

## 2026-12-13 — Lote 7: sin conexión y app instalada (ADR-066) — rama `fase5/lote7-sin-conexion`, PR #29 (fusionado; ver arriba)

- Leer `docs/decisions/ADR-066-offline-queue-and-installed-app.md`.
- Sin migración. `CACHE_VERSION` = `nci-lct-v5`. Fusionado y desplegado después.
- Cambio de contrato: un comando inválido en la sincronización del conductor ya no devuelve 400; vuelve `REJECTED` dentro de un 200.
- Para el dueño: D9 (abrir la app del conductor sin señal) sigue pendiente; las fotos sin enviar de más de 7 días se borran del teléfono (regla de ADR-012 que ahora sí se cumple).
- UI-02: el fallo de la pantalla «Sin conexión» que sospechaba la auditoría no se reprodujo; aun así quedó autónoma.
- El registro de la fusión del PR #28 viaja en este PR.

---

## 2026-12-13 — PR #28 (lote 6) fusionado y desplegado

- `main` = `641ad3a`; el estado de Vercel de ese commit es «Deployment has completed». Fusionado por la sesión principal a pedido del dueño («Sí, migra y fusiona»).
- Migración `20261213000000_service_type_container_data` aplicada en la nube. Respaldo previo: `backups/2026-12-13_11-52-19` (carpeta principal, ignorada por git).
- No comprobado en Production con sesión: listas del portal e historial, formularios, confirmaciones, incidencias, casilla de contenedor, reprogramación.
- Este registro está en un commit local de `fase5/lote6-portal`: llevarlo en el PR del próximo lote.
- **No migrar nada más ni empezar otro lote sin decisión del dueño.**

---

## 2026-12-13 — Lote 6: portal y operación diaria (ADR-065) — rama `fase5/lote6-portal`, PR #28 (fusionado; ver arriba)

- Leer `docs/decisions/ADR-065-portal-and-daily-operation.md`.
- `20261213000000_service_type_container_data` **ya está aplicada en la nube** (2026-12-13, con aprobación del dueño; respaldo `backups/2026-12-13_11-52-19`). El PR ya se fusionó.
- El dueño decidió el 2026-12-13 las cuatro partes (incidencias, confirmaciones, contenedor por servicio, reprogramar).
- En la corrida completa de la primera parte, `TRK-001` falló una vez (el envío tras «Sí, revocar» no ocurrió) y no volvió a pasar: 6 de 6 repetida sola y una segunda corrida completa en verde. Causa sin determinar.
- Visto y no tocado: «Viajes activos hoy» del horario del conductor cuenta todos los viajes activos; rechazar una solicitud no pide confirmación.

---

## 2026-12-13 — PR #27 (lote 5) fusionado y desplegado

- `main` = `4e65308`; el estado de Vercel de ese commit es «Deployment has completed». Fusionado y migrado por la sesión principal a pedido del dueño («Sí, migra y fusiona»).
- Migración `20261212200000_container_free_days` aplicada en la nube. Respaldo previo: `backups/2026-12-13_06-55-14` (carpeta principal, ignorada por git).
- No comprobado en Production con sesión: verificación de documentos, relojes de contenedor, horario del conductor, carga peligrosa.
- Sigue por confirmar: «el día del evento es el día 1» (terminal y naviera), roles que verifican documentos y que hazmat exija documentos verificados.
- **No migrar nada más ni empezar otro lote sin decisión del dueño.**

---

## 2026-12-12 — Lote 5: cumplimiento, contenedores y fechas (ADR-064) — rama `fase5/lote5-cumplimiento` (fusionado; ver arriba)

- Leer `docs/decisions/ADR-064-compliance-containers-dates.md`.
- **Antes de fusionar** (cada paso en la nube necesita aprobación del dueño): 1) respaldo y `db:deploy` de `20261212200000_container_free_days`; 2) fusionar. Solo se aplicó en la base local.
- Documentos en la nube (2026-12-13, solo lectura, autorizado por el dueño; lo ejecutó la sesión principal): 12, todos de empresas demo; 0 «Pendiente»; 2 vencidos con bloqueo (seguro de vehículo, 2026-11-10); 2 vencidos sin bloqueo; 8 vigentes.
- Por confirmar con el dueño: regla «el día del evento es el día 1» (terminal y naviera), roles que verifican documentos, y que hazmat siga exigiendo documentos verificados.
- Sigue en pie: no empezar otro lote sin decisión del dueño.

---

## 2026-12-12 — PR #26 (lote 4, parte) fusionado y desplegado

- `main` = `4d35ae7`; el estado de Vercel de ese commit es «Deployment has completed». Fusionado a pedido del dueño, con la migración `20261212170000_financial_entry_void` ya aplicada en la nube.
- Los montos con centavos, la anulación de líneas y la paginación de «Listos para facturar» ya están en Production. No se han comprobado allí con sesión iniciada.
- Pendiente: FIN-06–11, FIN-13, DB-15 (lote 4) y COD-09/10, CR-02/03, SEG-03, AUTZ-01/02/03, DB-11 (lote 3). **No empezar otro lote sin decisión del dueño.**

---

## 2026-12-12 — Migración de ADR-063 aplicada en la base de la nube

- `20261212170000_financial_entry_void` aplicada con aprobación del dueño («Sí, aplíquela»). `db:deploy --status` al día. El PR #26 ya se puede fusionar (lo decide el dueño). `harden.sql` no se corrió: no hay tablas nuevas.
- Respaldo previo cifrado, verificado y restaurado: `backups/2026-12-12_17-44-15` (carpeta principal, ignorada por git).

---

## 2026-12-12 — Lote 4 (parte): dinero y facturación (ADR-063) — rama `fase5/lote4-dinero`, sin fusionar

- Leer `docs/decisions/ADR-063-money-and-billing.md`.
- **No fusionar antes de migrar:** `main` se despliega solo y el código lee `voided_at`. Orden: aplicar `20261212170000_financial_entry_void` en la base de Supabase, la única en la nube (con aprobación del dueño; pasos en el ADR), y después fusionar. Solo se aplicó en la base local.
- Pendiente del lote 4: FIN-06, FIN-07, FIN-08, FIN-09, FIN-10, FIN-11, FIN-13 y DB-15.

---

## 2026-12-12 — PR #25 (lote 3, parte) fusionado y en Production

- `main` = `9fb6ecc`; Production `dpl_4qkxkVbNExgXvfMoVztXDsrvnPe8` READY. Sin migración ni cambios de variables. Fusionado a pedido del dueño.
- Desde ahora el conductor no puede enviar la evidencia sin firmar. Los POD emitidos antes no se han revisado (haría falta permiso, solo lectura).
- Siguiente: esperar la decisión del dueño sobre el lote 4 y el resto del lote 3.

---

## 2026-12-12 — Lote 3 (parte): conductor y prueba de entrega (ADR-062) — rama `fase5/lote3-conductor`, sin fusionar

- Leer `docs/decisions/ADR-062-driver-and-proof-of-delivery.md`. **Sin migración.** Parte de `origin/main` `c1a251a`. No se tocó la nube.
- Al desplegar, el conductor ya no puede enviar la evidencia sin firmar. Antes de usar en real conviene revisar (solo lectura, con permiso) los POD ya emitidos sin firma.
- Pendiente del lote 3 del plan: COD-09, COD-10, CR-02, CR-03, SEG-03, AUTZ-01, AUTZ-02, AUTZ-03, DB-11.

---

## 2026-12-11 — Lote 2: cuentas, alta de empresa y consentimiento (ADR-061) — fusionada a `main` (PR #23, `c1a251a`)

- Leer `docs/decisions/ADR-061-accounts-and-consent.md`. **Sin migración.** Fusionada el 2026-12-12 con los 5 checks en verde; Production READY (`dpl_Dq4Rv7X6…`), `/login` y liveness 200. El E2E del PR falló una vez por la duplicación del streaming de `loading.tsx` en las pruebas (arreglada en el PR #24, `41139cb`, solo pruebas). Lo de «Antes de desplegar» sigue vigente: ya está desplegado, así que las empresas con `soporte@nci.local` no envían correos de operaciones hasta configurar el suyo y la IA externa pide consentimiento.
- Reglas puras y probadas en `account-claim-rules.ts`, `support-mail-rules.ts` y `ai/external-consent.ts`; el consentimiento de IA vive en `TenantAiSetting.config`.
- **Antes de desplegar:** (1) las empresas con `soporte@nci.local` dejan de enviar correos de operaciones hasta configurar el suyo (Configuración); (2) las que tenían el «Motor IA» activo dejan de usar DeepSeek hasta que su propietario lo consienta; (3) las sesiones de soporte abiertas sin caducidad en la nube necesitan un `UPDATE` aprobado; (4) revisar en solo lectura, con permiso, membresías inesperadas creadas por el hueco SEG-01.
- Decisiones del dueño: D6 aplicada según la recomendación (correo con cuenta existente solo por invitación). **D7 (IA externa: conservar o retirar) sin decidir**; la recomendación del plan es retirarla hasta una revisión legal.
- Fuera del lote y pendiente: AUTZ-04, AUTZ-06, AUTZ-07, SEG-07 (columna para TOTP), SEG-08.

---

## 2026-12-11 — Lo que se prueba es lo que se despliega (ADR-060): fusionada a `main` (PR #22, `0104cd5`)

## 2026-12-12 — Duplicados intermitentes en la E2E: era el streaming (rama `fix/driver-duplicate-render`)

- **Causa (reproducida contra `next start`):** `src/app/t/[tenantSlug]/loading.tsx` hace que Next envíe primero el esqueleto y después la página real en `<div hidden id="S:0">`. Mientras React 19.2 la revela hay, ~50 ms y a veces pasado el evento `load`, dos `#contenido-principal` en el DOM (en 120 cargas del conductor: 40 con dos copias en algún instante; 2 de 80 aún al volver `page.goto`). La copia extra siempre está dentro de `[hidden]`: el usuario no ve duplicado. Un locator de Playwright sí la cuenta y `strict mode` falla sin reintentar.
- **Arreglo (solo pruebas):** `tests/e2e/helpers/streaming.ts` (`waitForStreamSettled`, `gotoSettled`), usado en `runtime-auth-isolation` y `service-workflow`; nueva `streaming-duplicates.spec.ts` (STREAM-DUP-001). No cambió código de la app.
- Latente: otros specs hacen `page.goto` a páginas del tenant con locators estrictos sin esperar (p. ej. `pwa-photo-sync`, `navigation-links`, `tracking-position`); usar `gotoSettled` si alguno aparece intermitente.
- Pruebas: ver `VERIFICATION_LATEST.md`.

---

## 2026-12-11 — Lo que se prueba es lo que se despliega (ADR-060): rama `fase5/lote1-build-produccion`

- Leer `docs/decisions/ADR-060-production-build-in-ci.md`. **Sin migración.** Parte de `origin/main` (`3b7610c`).
- Con Next 16.2.10 el build de producción tardaba ~45 s en reflejar lo guardado; con 16.5.1, 0,3 s. CI probaba `next dev`, por eso no lo veía. Ahora la E2E de CI usa `next start` con `TZ=UTC`; local: `pnpm test:e2e:prod`.
- `pnpm security:audit` es estricto; las 10 excepciones (motivo y vencimiento 2027-03-11) están en `docs/dependency-audit-exceptions.json`. Renovarlas exige releer el motivo.
- El CI del PR pasó completo (auditoría estricta y E2E sobre `next start` incluidas). Production READY; el repintado con sesión no se probó en la nube (no se teclean credenciales en `vercel.app`).

---

## 2026-12-11 — Demostración con una empresa: fusionada a `main` (PR #21, `9d3777d`)

- Leer `docs/DEMO_EMPRESA_GUIDE.md` (guion, preparación y límites) y `docs/PRODUCTION_LAUNCH_PLAN.md` (sección 0: la demostración usa lo que ya existe, sin costo nuevo). **Sin migración.** Parte de `origin/main` (`ceeb149`).
- Código: solo textos. Barrido de tildes con un script que edita únicamente cadenas y texto JSX (no identificadores, rutas, valores en mayúsculas ni cabeceras CSV). Las cabeceras de `export/[kind]` siguen sin tilde a propósito (consumidores externos).
- No se pudo probar en la nube con sesión (no se teclean credenciales en `vercel.app`): el ensayo con sesión lo hace el dueño con la guía.
- Pendiente del dueño: nombre de la empresa y correo del propietario; confirmar el plan de Supabase; decidir si se retiran las cuentas demo (`pnpm demo:purge`).
- El botón «Avanzar» que a veces se queda cargando no se reprodujo: 1,2 a 1,4 s en local con 34 viajes de prueba.

---

## 2026-12-07 — POD descargable en «Documentos autorizados»: fusionada a `main` (PR #20, `64550a5`)

- Addendum de `docs/decisions/ADR-059-evidence-review.md`. **Sin migración.** Parte de `origin/main` (`83fdf0d`).
- Cambio: una condición en `api/t/[tenantSlug]/documents/[documentId]/route.ts` y la prueba `EVIDENCE-004`.
- Fusionada el 2026-12-08 con OK del dueño y CI en verde; Production READY `dpl_BzJwdPFv…`, `/login` y liveness 200. Pendiente: probar la descarga con sesión de cliente en Production.
- Trampa: `security:check` exige que esa ruta contenga literalmente `status !== "AVAILABLE"`.

---

## 2026-12-07 — Ver la evidencia antes de aprobar (ADR-059): fusionada a `main` (PR #19, `4e741c7`)

- Leer `docs/decisions/ADR-059-evidence-review.md`. **Sin migración.** Parte de `origin/main` (`52095c9`). El PR #18 (ADR-057) se fusionó a `main` (`5edbdae`) y se incorporó a esta rama; solo chocó este documento.
- Nuevo: ruta `api/t/[tenantSlug]/evidence/[documentId]`, permiso `tenant.evidence.view`, `isEvidenceFileReadable`, enlaces y firma en `trip-operations-card.tsx`, `tests/e2e/evidence-review.spec.ts`.
- Fusionada el 2026-12-07 con OK del dueño y CI en verde; Production READY `dpl_7H8naDw5…`, `/login` y liveness 200.
- Pendiente: probar «Ver foto» con sesión en Production; corregir el 403 del POD en la lista de documentos del portal; ofrecer la evidencia en el historial.
- Trampas: en la carpeta principal `pnpm lint` revisa también `.claude/worktrees/` y falla por código ajeno (usar `--ignore-pattern '.claude/**'`); con el servidor de desarrollo en frío el primer login puede pasar de 30 s.

---

## 2026-12-06 — Rutas y ubicación en vivo (ADR-057, BORRADOR): fusionada a `main` (PR #18, `5edbdae`)

- Leer `docs/decisions/ADR-057-routes-and-live-location.md` (recomendación, plan, costos y 6 decisiones del dueño) y `docs/ROUTES_AND_LIVE_LOCATION_RESEARCH.md` (fuentes con marca verificado / extracto / no verificado).
- Worktree: `.claude/worktrees/rutas-ubicacion` desde `origin/main` (`63cd84e`). Sin migración, sin cuentas ni claves.
- Fusionada el 2026-12-07 con OK del dueño y CI en verde; Production READY `dpl_6RT25SbR…`, `/login` y liveness 200. El módulo sigue apagado; antes de encender Waze en una empresa real, revisión legal de sus términos.
- Código: módulo `navigation_links` apagado; `src/lib/domain/navigation-links.ts`, `src/components/offline/trip-navigation-links.tsx`, app del conductor; E2E `NAV-001`.
- No activar el proveedor `google` existente (ver ADR-057: guardado de resultados, hora pasada, tramo final, tope de gasto).
- La ubicación en vivo NO está construida: espera decisiones y revisión legal.
- Se copió `.env.local` (base local) al worktree; está ignorado por git.
- Pruebas: ver `VERIFICATION_LATEST.md`. Trampa: correr la E2E justo después de `pnpm build` dio 404 en rutas existentes; borrar `.next` antes.

---

## 2026-12-06 — Sin ETA inventada ni mapa demo en empresas reales (ADR-058): fusionada a `main` (PR #17, `c521348`)

- Leer `docs/decisions/ADR-058-no-invented-eta-or-demo-map.md`. **Sin migración.** Parte de `origin/main` (`63cd84e`).
- Nuevo: `src/lib/server/trip-eta-actions.ts`, `ETA_EDITABLE_TRIP_STATUSES` (state-machine), desplegable «Indicar hora de llegada» en la tarjeta de viaje. `createThrowawayTenant` admite `isDemo: false`.
- Fusionada el 2026-12-07 con OK del dueño y CI en verde; Production READY `dpl_A8Agdw…`, `/login` y liveness 200. La limpieza de ETA antiguas estaba aprobada, pero la nube solo tiene empresas demo: 0 filas afectadas, nada ejecutado.

---

## 2026-12-06 — Objetivos táctiles y aviso PWA (addendum de ADR-056): fusionado (PR #16, `63cd84e`)

- Origen: recorrido móvil en Production con la sesión del propietario. El aviso PWA (`register-service-worker.tsx`, fijo abajo) tapaba la barra inferior (`shell-chrome.tsx`) hasta cerrarlo.
- Cambios: la barra lleva `data-bottom-nav`; el aviso lleva la clase `floating-notice`; en `globals.css`, por debajo de `lg` y con `body:has([data-bottom-nav])`, el aviso sube `3.75rem + safe-area`. Botones del aviso: `min-h-11` y cerrar `size-11`. Regla `pointer: coarse`: `min-height` 2.75rem (antes 2.5rem). Sin migración.
- Ojo: las medidas «Seguridad 42×36, Salir 81×36…» salieron de Chrome de escritorio (puntero fino), donde la regla táctil no aplica; en teléfono real ya eran de 40 px.
- Trampa: la regla del aviso está sin `@layer` a propósito, para ganar a `sm:bottom-4` de Tailwind.

---

## 2026-12-06 — Rediseño responsive y de navegación (ADR-056): fusionado (PR #15, `f31ca31`)

- Leer `docs/decisions/ADR-056-ui-audit-and-responsive-redesign.md`. **Sin migración, sin servicios nuevos.** Parte de `main` con ADR-055 ya fusionado (PR #14, `df3c6fd`).
- Verificado (2026-12-06, tras el rebase): tsc, lint, 2073 unitarias, 153 de BD, security:check, build y E2E completa 134 + 2 intermitentes (`panama-modules:42` por enlace duplicado del streaming; `AI-E2E-002` por `ERR_ABORTED`), 0 fallos. Detalle y lo no verificado en `VERIFICATION_LATEST.md`. PR abierto sin fusionar: fusionar redespliega Production y lo decide el dueño.
- Causa raíz de los desbordes móviles: `grid` de Tailwind sin columnas = pista `auto`. Ahora `.grid { grid-template-columns: minmax(0,1fr) }` en la capa `components` (globals.css); los `grid-cols-*` la reemplazan. Y `button { font: inherit }` vive en `@layer base`, si no ganaba a `text-sm`/`font-semibold`.
- Nuevo: `BottomNav` y menú «Más» (`shell-chrome.tsx`; solo grupos con `shortLabel`, hoy los cuatro primeros de `tenant-nav.tsx`), `StackedTableEnhancer` (`DataTable` apila bajo 640 px; `stack={false}` lo desactiva), `GlobalSearch` + `GET /api/t/<slug>/search` + `src/lib/server/global-search.ts` (pruebas en `tests/db/global-search.db.test.ts`). Herramienta: `pnpm exec tsx scripts/ui-audit.ts <carpeta-de-salida> [baseURL] [perfiles] [rutas]` (solo local; cuentas demo; capturas de 375/768/1440/1920 px y medición de desborde, objetivos táctiles y consola).
- Contratos E2E intactos (etiquetas, roles, testids). Nombres accesibles nuevos: «Más», «Buscar (Ctrl+K)», «Navegación inferior»; «PWA conductor» pasó a «App del conductor».
- El dueño marcó a la vez las tres funciones nuevas y «Solo lo ya hecho»; se construyeron las tres. Pendiente de su decisión: unificar el menú de administración con el operativo (cambia ADR-039), modo oscuro (descartado por ahora).
- Trampas: tras editar `globals.css` el servidor de desarrollo puede servir CSS viejo (reiniciarlo y borrar `.next/dev`); las pruebas E2E fijan el puerto 3000 y el `pnpm dev` de otra sesión puede estar ahí sirviendo otro código.

---

## 2026-12-05 — Hallazgos de interfaz del recorrido (ADR-055): fusionada a `main` (PR #14, `df3c6fd`)

- Leer `docs/decisions/ADR-055-interface-findings-walkthrough.md`. **Sin migración.** Tildes/eñes (script sobre literales; no se tocan enums, claves, URL, CSV ni datos de ejemplo), fechas día/mes en hora de Panamá, archivos de evidencia sin liberar visibles en la tarjeta del viaje, `prefetch={false}` en `/trips`.
- Pruebas que buscaban texto sin tilde actualizadas (unitarias y E2E). Al editar textos nuevos, escribirlos con tilde; las E2E y `scripts/capture-screenshots.ts` buscan etiquetas por su texto.
- Fusionada y desplegada en Production (2026-12-06). Pendiente: descarga de la evidencia desde el centro de control. Una sesión aparte trabaja el rediseño premium; parte de esta rama.
- Trampa de pruebas: nunca dos corridas E2E a la vez (se pisan en la base compartida y dan tiempos agotados falsos); `pgrep` debe buscar `@playwright/test/cli.js`.

## 2026-12-05 — Reconstrucción de imágenes sin antivirus (ADR-054): fusionada a `main` (PR #13, `836bab1`)

- Leer `docs/decisions/ADR-054-image-cdr-release.md`. **Sin migración.** Alternativa gratuita a ClamAV para las fotos (las firmas no pasan por el pipeline): sharp decodifica y re-codifica cada imagen al subirla (siempre) y, solo con `IMAGE_CDR_RELEASE_WITHOUT_AV=true`, una imagen se libera sin antivirus reconstruyéndola otra vez en el momento de liberarla. PDF: sin cambios (fail closed).
- Fusionada con OK del dueño tras CI 5/5 verde. Production `dpl_4JFbrz9Z…` READY; `/login` y liveness 200; el health público da 503 solo por `clamav` (log `health.degraded` con `checks: "clamav"`), así que `image_cdr` funciona en Vercel. **Interruptor encendido** con OK del dueño («Sí, encenderla»): `IMAGE_CDR_RELEASE_WITHOUT_AV=true` en Vercel (Production y Preview) y Production redesplegada (`dpl_99eFobUS…`). Las fotos atascadas de los últimos 7 días salen en la siguiente corrida del cron (09:00 UTC). Para apagarlo: borrar la variable o cambiarla y redesplegar.
- Cambio visible aun con la variable apagada: las fotos se guardan recomprimidas (JPEG 85, ≤ 4 096 px) y una imagen corrupta (p. ej. PNG con CRC inválido) se rechaza al subirla. El fixture PNG de `service-workflow.spec.ts` tenía CRC inválido y se reemplazó.
- Pendiente: observar la primera liberación real en la nube (foto subida en Production que quede «disponible», o log del cron con re-escaneados; desde esta sesión no hay acceso SQL a staging ni sesión de conductor en Production); PDF sin antivirus (opción B: Oracle Always Free, decisión del dueño).

---

## 2026-12-05 — Aviso por kilometraje (ADR-053) y FK diferida (ADR-052): fusionada a `main` (PR #12, `ae14012`) y migrada en staging

- Leer `docs/decisions/ADR-053-service-due-by-km.md` y `ADR-052-maintenance-asset-fk-deferred.md`.
- Migración aditiva (2 columnas nulas en `vehicles`) aplicada en staging con OK del dueño: respaldo cifrado verificado (`backups/2026-12-05_18-14-52`, 267 KB) → `db:deploy` (solo esta migración pendiente) → comprobación de solo lectura (RLS 75/75 tablas sin contar `_prisma_migrations`, 0 privilegios `anon`/`authenticated`, columnas presentes y nulas) → fusión. Production `dpl_FcLm1gxG…` READY, `/login` y liveness 200. El primer respaldo (`2026-12-05_18-14-31`) es de la base LOCAL (faltaba `BACKUP_DATABASE_URL`) y no sirve para staging.
- Revisión independiente hecha: 2 hallazgos medios y 3 bajos corregidos con prueba de regresión (detalle en el ADR).
- Pendiente: que alguien registre odómetros (sin lecturas no hay aviso por km); reporte del odómetro por el conductor; umbral de 1 000 km fijo; carrera del registro manual sin prueba automática.

---

## 2026-12-05 — Índice de viajes por fecha (ADR-051): fusionada a `main` (PR #10, `45de7a2`) y migrada en staging

- Leer `docs/decisions/ADR-051-trip-scheduled-index.md`. Migración **aditiva** (un `CREATE INDEX` en `trips(tenant_id, scheduled_at)`), aplicada solo en la base local.
- Migración aplicada en staging con OK del dueño (respaldo cifrado verificado → `db:deploy` → RLS 76/76 y 0 privilegios comprobados → fusión). Production `dpl_3G12rcHd…` READY, `/login` y liveness 200. El efecto en rendimiento no se midió con datos grandes.

---

## 2026-12-05 — Rentabilidad sin cifras parciales silenciosas (ADR-050): fusionada a `main` (PR #9, `f656010`)

- Leer `docs/decisions/ADR-050-profitability-line-cap.md`. **Sin migración.** Las líneas financieras se leen por páginas hasta 50 000 (pantalla) o 20 000 (PDF/CSV). Si hay más: la pantalla avisa que las cifras son parciales y el PDF/CSV responden 422 pidiendo acotar el periodo. Antes se cortaba en 10 000 sin avisar.
- Verificado en local (ver `VERIFICATION_LATEST.md`). Fusionada con OK del dueño tras CI 5/5 verde; Production `dpl_FwGkLBPd…` READY, `/login` y liveness 200 (sin sesión ni datos reales).
- Pendiente (necesita aprobación del dueño): índice `(tenantId, scheduledAt)` en `Trip` (migración sobre la base compartida); agregación en SQL para quitar el tope.

---

## 2026-12-05 — Órdenes antiguas con código libre (ADR-049): fusionada a `main` (PR #8, `8b4fd3c`)

- Leer `docs/decisions/ADR-049-maintenance-legacy-codes.md`. **Sin migración.** La guarda de asignación y la lista de la pantalla de viajes ahora encuentran órdenes escritas con otras mayúsculas o espacios; `/maintenance` muestra «Órdenes con activo desconocido» con un formulario para corregirlas (solo huérfanas, auditado). Una sola normalización de códigos en guarda, rentabilidad y servicios por vencer.
- Verificado en local (ver `VERIFICATION_LATEST.md`). Fusionada con OK del dueño tras CI 5/5 verde; Production `dpl_J2gvLwJT…` READY, `/login` y liveness 200 (sin sesión ni datos reales de una flota).
- Pendiente opcional: clave foránea orden→activo (migración). La prueba E2E de punta a punta de la guarda con una orden antigua ya existe (`maintenance-legacy-guard.spec.ts`, fusionada: PR #11, `68f270e`).

---

## 2026-12-04 — Código de activo validado contra la flota (ADR-048): fusionada a `main` (PR #7, `12bdb8e`)

- Leer `docs/decisions/ADR-048-maintenance-asset-validation.md`. **Sin migración.** Registrar una orden de mantenimiento exige que el código exista en la flota del tenant (vehículo o equipo; en vehículos sirve también la placa) y se guarda el código canónico, de modo que la guarda de asignación (comparación exacta) y la rentabilidad siempre encuentren la orden. Antes una orden con «vh-1» o un código inexistente no bloqueaba nada. Además la casilla «Bloquea el equipo» desmarcada ahora sí funciona.
- Verificado en local (ver `VERIFICATION_LATEST.md`). Fusionada con OK del dueño tras CI 5/5 verde; Production `dpl_EoQS374a…` READY, `/login` y liveness 200 (sin sesión ni datos reales de una flota).
- Pendiente opcional: reporte de órdenes antiguas con código fuera de la flota; clave foránea orden→activo (exige migración).

---

## 2026-12-04 — Rentabilidad por periodo (ADR-047): fusionada a `main` (PR #6, `b5f1efe`)

- Leer `docs/decisions/ADR-047-profitability-period.md`. **Sin migración.** La pantalla Rentabilidad y sus descargas (PDF y CSV) aceptan `?periodo=` (`todo`, `mes`, `mes_anterior`, `30d`, `90d`, `anio`, `personalizado` + `desde`/`hasta`). Días de Panamá; viajes por fecha programada, mantenimiento por fecha de finalización. En pantalla un valor inválido avisa y muestra todo el historial; en descargas responde 400.
- Verificado en local (ver `VERIFICATION_LATEST.md`). Fusionada con OK del dueño tras CI 4/4 verde (incluido E2E); Production `dpl_FwkYHN1n…` READY, `/login` y liveness 200 (no se probó con sesión ni datos reales de una flota).
- Decisiones abiertas del dueño (opcionales): avisar por kilometraje (odómetro periódico + migración); validar el código de la orden de mantenimiento contra la flota al crearla.

---

## 2026-12-04 — Rentabilidad por activo (ADR-046): fusionada a `main` (PR #5, `214f6cc`)

- Leer `docs/decisions/ADR-046-asset-profitability.md`. **Sin migración.** La pantalla Rentabilidad ya tenía «Por conductor» y «Por equipo»; se corrigió el conductor (por id, no por nombre), se añadió «Por remolque o chasis» y el margen de vehículo y remolque descuenta el mantenimiento completado (margen neto). Un código de mantenimiento que no existe en la flota aparece marcado.
- Verificado en local (ver `VERIFICATION_LATEST.md`). Fusionada con OK del dueño tras 5/5 checks de GitHub (incluido E2E); Production READY y `/login` 200 (no se probó con datos reales de una flota).
- Decisiones abiertas del dueño (opcionales): avisar por kilometraje (exige odómetro periódico + migración); validar el código de la orden de mantenimiento contra la flota al crearla; filtro por fechas en la rentabilidad.

---

## 2026-12-04 — «Servicios por vencer» (ADR-045): fusionada a `main` (PR #4, `4f6bc56`)

- Leer `docs/decisions/ADR-045-services-due.md`. **Sin migración.** Aviso por fecha (vencido / por vencer a 30 días) a partir de la última orden completada con «próximo servicio»; se ve en `/maintenance` y en la bandeja del Resumen (solo con el módulo `maintenance` encendido y rol con `tenant.maintenance.view`). El km solo se muestra como dato: no hay odómetro en vivo.
- Verificado en local (ver `VERIFICATION_LATEST.md`). Fusionada con OK del dueño; el despliegue de Production quedó READY y `/login` responde 200 (no se probó con datos reales de una flota). Decisión opcional del dueño: avisar por kilometraje exigiría registrar el odómetro de forma periódica (campo nuevo + migración).

## 2026-12-04 — Seguimiento para el cliente final y posición del conductor (ADR-043/044): rama `feat/fase3-seguimiento-posicion`, sin fusionar

- **Fusionado a `main` el 2026-12-04 con el OK del dueño («Sí, fusionar»):** PR #3, squash `9b96382`. Production `dpl_FTAX6cXx…` READY; `/api/internal/liveness` 200; `/seguimiento/<token inventado>` responde «Enlace no válido o vencido» con `Permissions-Policy geolocation=(self)`, `Referrer-Policy no-referrer` y `X-Robots-Tag noindex`; sin errores/avisos de runtime. No verificado en la nube: crear un enlace real con sesión, correo real, teléfono real.
- (Histórico) **PR #3 (borrador)** https://github.com/carlos2190alfredo-spec/nci-logistics-control-tower/pull/3, commit `61e6fbe`. No fusionar antes de aplicar la migración en staging (con OK del dueño).

- Decisiones del dueño (2026-12-04): confirmó los supuestos de ADR-042 (USD, ITBMS referencial, propietario/administrador editan tarifas); enlace de seguimiento y correos de hitos **apagados por defecto**; posición del conductor «con consentimiento explícito».
- Hecho: enlace público `/seguimiento/<token>` (solo hash en BD, 30 días, revocable, máx. 5 por viaje, correo opcional, correos de hitos que no repiten el enlace); posición puntual del conductor al cambiar de estado con consentimiento versionado (5 decimales, 90 días, se borra al retirar, solo cola offline, visible solo para propietario/administrador/gerente de operaciones). Módulos `tracking` y `driver_position` apagados por defecto, incluso en tenants existentes (`defaultEnabled`).
- **Migración nueva** `20261204131432_phase3_tracking_links_and_driver_position` (4 tablas, CHECKs, RLS activado). **Aplicada en staging el 2026-12-04 con OK del dueño («Sí, aplicar en staging»)**: respaldo cifrado `backups/2026-12-04_15-11-21` (255,1 KB, `backup:verify` OK) + restauración real en Postgres local descartable (72 tablas: users 8, tenants 2, trips 15) → `pnpm db:deploy` (era la única pendiente; `--status` «up to date») → la propia migración activó RLS (no hizo falta `harden.sql`) → comprobado en staging: RLS 76/76 tablas, las 4 nuevas con RLS, 0 privilegios de `anon`/`authenticated`. PR #3: CI verde (Lint/Typecheck/Test/Build, Dependency audit, Playwright E2E, Vercel Preview). **Sigue sin fusionarse** (fusionar a `main` redespliega Production: requiere OK del dueño).
- **Pendiente legal:** el texto de consentimiento (`LOCATION_CONSENT_PARAGRAPHS`) es un borrador; no activar `driver_position` en una empresa real sin revisión legal. `Permissions-Policy` ahora permite `geolocation=(self)`.
- Verificado: ver `VERIFICATION_LATEST.md` (tsc, eslint, 1969 unitarias, 90 BD, build, E2E 117 + 4 intermitentes + 1 fallo ajeno que pasa en aislado).
- Trampa de entorno: el puerto 3000 lo toma a veces un render de Remotion de otro proyecto; no matarlo, esperar y arrancar `pnpm dev` propio antes de Playwright.

## 2026-12-04 — CI de E2E en verde en la rama (ADR-041)

- **Fusionado a `main` el 2026-12-04** (PR #2, squash `09204cf`, tras CI en verde y con el OK del dueño «Hazlo todo tú solo»). Deploy de Production `dpl_DWghwB5o…` en READY: liveness 200, sin errores de runtime; `/api/internal/health` sigue 503 UNHEALTHY (ClamAV/Fly sin tarjeta, causa no confirmada). La migración ADR-042 ya estaba en staging antes de fusionar.
- El job «Playwright E2E» pasó en GitHub en `7807c9a` y `3c6c8cf` (PR #2, borrador). Hacía falta, además de sustituir MinIO, fijar `ubuntu-24.04` (Playwright 1.57 no soporta ubuntu 26.04). El PR #2 sigue en borrador; **no se fusionó** (Production en 503 por ClamAV de Fly). La migración de ADR-042 ya está aplicada en staging (2026-12-04), así que el Preview de la rama tiene las tablas nuevas; Production y Preview comparten la misma base y la migración es aditiva.

## 2026-12-03 — Tarifario y «Listo para facturar» (ADR-042): en la rama `feat/fase2-simplificar`, sin desplegar

- Leer `docs/decisions/ADR-042-rate-card-and-ready-to-bill.md` (supuestos reversibles: USD, ITBMS solo referencial, edición por propietario/administrador).
- **Migración nueva** `20261204011333_phase3_rate_cards_and_billing_marks` (aditiva, 2 tablas con CHECK de dinero). **Aplicada en staging el 2026-12-04 con OK del dueño («Si»)**: respaldo cifrado `backups/2026-12-04_01-51-54` (248,5 KB, `backup:verify` OK) + restauración real en Postgres local descartable (70 tablas, 2 tenants, 15 viajes) → `pnpm db:deploy` (era la única pendiente; `--status` ahora «up to date») → RLS activado con `ALTER TABLE … ENABLE ROW LEVEL SECURITY` sobre `rate_cards` y `trip_billing_marks` como `nci_app` (dueño de las tablas; `harden.sql` completo no se corrió por necesitar el rol `postgres`) → comprobado: RLS 72/72 tablas, 0 privilegios de `anon`/`authenticated`. El Preview `dpl_9vFeFDcn…` (commit 8698030) está READY, `/api/internal/liveness` 200 y una página con lectura de BD responde; `/api/internal/health` da 503 UNHEALTHY (consistente con ClamAV/Fly sin tarjeta, pero el endpoint público no detalla qué chequeo falla: no confirmado). **Sigue sin fusionarse a `main`** (redespliega Production; requiere OK). La pantalla `/finance/billing` con sesión no se recorrió en la nube.
- Verificado: tsc, eslint, 1922 tests, `test:db` 73, build, E2E completa 120 + 1 intermitente + 1 omitida, 0 fallos. Detalle en `VERIFICATION_LATEST.md`.
- Sigue bloqueado por el dueño (ADR-040): correos a clientes finales y posición del conductor (Ley 81). ClamAV/Fly: el dueño decidió (2026-12-04) NO reactivar Fly.io; antivirus apagado en staging, subidas en la nube aceptadas pero en cuarentena «Esperando escaneo» hasta que haya antivirus (falla cerrada) y health en 503 hasta que se apruebe otro alojamiento (addendum en ADR-036).

## 2026-12-03 — CI E2E: MinIO sustituido por Adobe S3Mock (ADR-041)

- `docker-compose.yml` y `.github/workflows/e2e.yml` ya no usan `minio/minio` (imagen no descargable). Local: `docker compose up -d minio` (nombre conservado, puerto 9000, volumen `s3mock_data`, usuario root). CI: servicios `minio` (S3Mock), `clamav` y espera previa al `storage:init`.
- Verificado en local: sonda S3 y 47 E2E con subidas (0 fallos). **Pendiente:** ver el workflow en verde en GitHub (se prueba abriendo un PR de esta rama a `main`; abrirlo no despliega nada). Si ClamAV tarda demasiado en el runner, subir `--health-retries`.

## 2026-12-03 — Fase 2, corte 2 (ADR-039): bloqueo de acciones, fases, bandeja de atención, perfiles — rama `feat/fase2-simplificar`, sin fusionar

- Leer ADR-039 (puntos 7–13) y ADR-040 (propuesta de Fase 3, no aprobada).
- Hecho: `requireModuleEnabled` en 13 acciones de contenedores/hazmat/mantenimiento/cumplimiento/rentabilidad; `dispatch-phase.ts` + pestañas en `/trips` y Resumen; `attention.ts` + `AttentionInbox`; `RoleOptions` en usuarios nuevos e invitaciones; arreglo de desborde móvil.
- Verificado: tsc, eslint, 1911 tests, `test:db` 66, `security:check`, build y E2E completa (115 + 4 intermitentes, 0 fallos). Detalle en `VERIFICATION_LATEST.md`.
- Rama publicada en `origin` (Preview READY, health 503 solo por ClamAV). **No se fusionó a `main`** (decisión del agente: Production está en 503 y fusionar redespliega Production; `AGENTS.md` pide aprobación explícita). Sin migración. La fase también se ve ya en la tarjeta del viaje.
- (obsoleto:) Nada desplegado ni fusionado; sin migración. Fusionada con OK del dueño tras CI 5/5 verde; Production `dpl_EoQS374a…` READY, `/login` y liveness 200 (sin sesión ni datos reales de una flota).
- Decisiones del dueño pendientes (ADR-040): moneda/ITBMS/editor del tarifario, correos a clientes finales con enlace de seguimiento, consentimiento Ley 81 para la posición del conductor. Sigue abierto: ClamAV en Fly.io (tarjeta del dueño; Production 503) y CI E2E por la imagen de MinIO.

## 2026-12-03 — Fase 2, corte 1 (ADR-039): navegación única y módulos opcionales — rama `feat/fase2-simplificar`, sin fusionar

- Leer `docs/decisions/ADR-039-phase2-single-navigation-and-optional-modules.md`.
- Hecho: menú en seis secciones (Hoy · Viajes · Clientes · Flota y conductores · Dinero · Configuración) y cinco módulos opcionales (`containers`, `hazmat`, `maintenance`, `compliance`, `finance`) por `TenantFeature` `module.<key>`; sin migración. Tenants existentes los conservan; los nuevos nacen apagados. Interruptor en Configuración → Módulos.
- Verificado: tsc, eslint, 1897 tests, `test:db` (66), `security:check`, build y comprobación manual en navegador local. E2E selectivas (`panama-modules`, `runtime-auth-isolation`, `catalog-access`, `onboarding-journey`): 20/20 pasan (Chromium de Playwright instalado el 2026-12-03 con OK del dueño). La E2E completa no se corrió; hacerlo antes de fusionar.
- Nada desplegado ni fusionado. No requiere migración de BD.
- **ClamAV/Fly (bloqueante en Production):** la prueba gratuita de Fly terminó (2026-12-03); Production `/api/internal/health` da 503 y las subidas en la nube quedan en cuarentena «Esperando escaneo» (falla cerrada, no se pierden). El dueño decidió el 2026-12-04 no reactivar Fly (ADR-036, addendum).
- Residual y pendientes de la Fase 2 en el ADR-039 (acciones de servidor de módulos apagados, tablero por fases, estados en 3 capas, 4 perfiles).

## 2026-11-16 — Fase 1 de simplificación (ADR-038): implementada, desplegada a staging y fusionada a `main`

- **Despliegue autorizado por el dueño el 2026-11-16 ("Sí, desplegar") y ejecutado hasta el Preview:** (1) uso frente a plan revisado en Supabase (2 tenants demo, todos por debajo de sus topes); (2) backup cifrado `backups/2026-11-16_19-55-22` (239,7 KB, `backup:verify` OK) y restauración real en una base local descartable (70 tablas, 2 tenants, 15 viajes); (3) `pnpm db:deploy` aplicó `20261115181215_phase1_catalogs_and_optional_equipment` y `--status` quedó sin pendientes; (4) `harden.sql` NO se re-ejecutó (necesita el rol `postgres`; la migración no creó tablas) y se comprobó en solo lectura: RLS en 70/70 tablas, 0 privilegios de `anon`/`authenticated`; (5) push de la rama `feat/fase1-catalogos-nuevo-viaje` → Preview de Vercel `dpl_Ep5Gav41…` en READY, con health `HEALTHY` y `/invitacion/<token inventado>` mostrando «Enlace no válido».
- **Fusionado a `main` el 2026-11-16** (PR #1, merge commit `f8d5b3d`, con autorización del dueño) → deployment de Production `dpl_3SwnnsudJwSe4HpfFRnqjn3dwHj8`. Se fusionó con la E2E de GitHub en rojo por una causa previa al PR (ver abajo). Rollback del código: Instant Rollback al deployment `dpl_Hh9QbnhYa3fponMBT9bj8sKbiUFK` (el último con el código anterior); la base no se restaura (migración aditiva).
- **CI de GitHub (hallazgo, previo al PR):** en un Linux limpio pasan lint, typecheck, tests, `security:check`, build y las 23 migraciones desde cero (1 m 54 s). El job de auditoría de dependencias fallaba en `pnpm install` por falta de `DATABASE_URL` (corregido en `ci.yml`, commit `61b87f0`). **El job «Playwright E2E» falla en todas las ejecuciones de `main` desde el 2026-11-13**: la imagen `minio/minio:RELEASE.2025-09-07T16-13-09Z` ya no se puede descargar (Docker Hub deniega el acceso y el tag no existe en quay.io) y el workflow nunca inicia el servidor MinIO. `docker-compose.yml:25` fija la misma imagen: una máquina nueva no podría levantarla. Tarea propuesta (sesión `ci-e2e-s3`): elegir otro almacén S3, ADR y dejar la E2E verde. Mientras tanto `main` no tiene E2E en CI; la E2E completa solo se corre en local.
- **No verificado en la nube:** ningún flujo con sesión (Primeros pasos, importación CSV, Nuevo viaje, invitación con correo real de Resend). Hay que recorrerlos a mano con una cuenta de staging; no se teclearon credenciales.
- **Observación (no relacionada con la Fase 1):** hacia las 19:59 UTC el health de Production dio 503 por `clamav` (el gateway de Fly respondía 503 en `/livez`) y volvió a HEALTHY solo en ~1 minuto. Causa no investigada (sin acceso al panel de Fly); conviene revisar los reinicios de la máquina y poner un monitor externo. **Se repitió a las 21:03 UTC tras desplegar `f8d5b3d`** (503 solo por `clamav`; la primera respuesta de `/livez` tardó 24 s y el health volvió a `HEALTHY` a los 40 s): parece un gateway lento al despertar o con poca memoria, no un efecto de la Fase 1. Revisar la máquina de Fly (reinicios, memoria, tamaño) o ampliar el tiempo de espera del check.
- Leer `docs/decisions/ADR-038-phase1-self-service-catalogs.md` (decisiones, implementado, pendiente y hallazgos de la revisión). La rama tiene 8 commits sobre `origin/main`.
- Hecho: catálogos (clientes, flota, lugares, tipos de servicio), Nuevo viaje, equipo opcional, Primeros pasos, menú "Mi negocio", importación CSV, acceso de clientes al portal y vínculo conductor↔cuenta. Verificado con tsc, eslint, 1822 tests, security:check, build y E2E completa (106 + 4 flaky por copias ocultas del streaming, 0 fallos).
- Código en la rama `feat/fase1-catalogos-nuevo-viaje` (publicada en `origin`).
- **Pruebas con BD real (hecho):** `pnpm test:db` (47 pruebas, `tests/db/`, solo contra la BD local: la guarda bloquea cualquier otro destino). Encontró y se corrigió un error de la importación de clientes (pérdida silenciosa de una fila con código explícito repetido). Detalle en ADR-038.
- **Invitaciones al equipo (hecho):** `/invitacion/[token]` ya existe (antes el correo llevaba a una página inexistente). Cuenta nueva con contraseña propia o cuenta existente solo con su sesión; enlace de un solo uso atómico; `/login?next=` estricto. Detalle y pruebas (60 con BD real, 3 E2E) en ADR-038.
- **Comprobación de seguridad arreglada:** `security-check.ts::grepMissing` fallaba en silencio (sintaxis de shell) y varias comprobaciones pasaban en vacío; ahora corre sin shell y falla si grep falla.
- **E2E de roles, aislamiento y límites (hecho):** `catalog-access.spec.ts` (ACCESS-001…004) con 4 mutaciones detectadas. E2E completa de regresión: 114 pasan + 3 flaky (`panama-modules`, copias ocultas del streaming) y 0 fallos.
- **Hora de la empresa (hecho, BIZ-08):** el motor de conductores, el contexto de IA, operations-insights y el cupo del copiloto leían día/hora de la zona del servidor (UTC en Vercel); ahora usan Panamá con helpers de `datetime.ts`. Detalle en ADR-038.
- Pendiente prioritario: recorrer a mano los flujos con sesión en staging, reparar el CI de E2E y confirmar con el dueño las cifras de plan (`tenant_plans`, sin validación comercial; ahora bloquean altas).
- Si Mailpit local no responde el saludo SMTP (`ETIMEDOUT`/"Greeting never received"): `docker restart nci-lct-mailpit`.
- Orden de despliegue (cumplido en esta fase): backup + `pnpm db:deploy` en staging + comprobar `harden.sql`; recién después push. Las E2E nuevas crean un tenant `zz-e2e-*` descartable y lo borran al final.

## 2026-11-13 (noche) — Endurecimiento de producción (ADR-037)

- Leer `docs/decisions/ADR-037-production-readiness-audit.md` y `docs/STAGING_DEPLOYMENT.md`.
- **Hecho con los conectores (2026-11-13):** `MAIL_PASSWORD` (API key de Resend solo de envío
  para `nciautomation.com`), `CRON_SECRET` y `APP_ENV=production` en Vercel Production
  (Preview sigue en `staging`). Los valores viven en `.env.staging.local` (local, ignorado).
- **Clave S3 hecha:** creada en Supabase con el Chrome del dueño (extensión de Claude); el ID lo cargó
  el conector de Vercel y el secreto lo pegó el dueño. Health 200 HEALTHY.
- **Pendiente:** probar con sesión una subida de evidencia (debe quedar `AVAILABLE`, documento
  `INTERNAL` hasta aprobar) y un correo real (recuperar contraseña con un correo propio). Opcional:
  `OPS_ALERT_EMAIL`.
- Tras definir variables: redesplegar (`git commit --allow-empty` + push) y verificar
  `/api/internal/health` en verde, una subida de evidencia y el correo de recuperación.
- Reseembrar staging (`APP_ENV=staging`, con `.env.staging.local`) para que los viajes demo con
  evidencia pendiente tengan su prueba de entrega.
- Para clientes reales: proyecto Supabase nuevo, `pnpm db:deploy`, `harden.sql`, `pnpm prod:bootstrap`,
  y retirar los datos demo con `pnpm demo:purge`.
- Programar `pnpm backup:postgres` y `backup:minio` en un equipo autorizado (nada corre solo).
- No está en el código y requiere decisión: CSP sin `unsafe-inline`, FK compuestas, imagen social.

## 2026-11-13 — Staging en la nube y rediseño (ADR-036)

- Leer `docs/STAGING_DEPLOYMENT.md` (runbook) y `docs/decisions/ADR-036-cloud-staging.md`.
- Los secretos de staging están en `.env.staging.local` (local, modo 600, ignorado por
  git). `MFA_ENCRYPTION_KEY` debe coincidir entre el seed y Vercel.
- Después de cada migración en staging, ejecutar `infra/supabase/harden.sql`.
- Correr una sola suite E2E por vez. `pnpm e2e:cleanup --apply` tras cada suite.
- **Pendiente:**
  - `flyctl auth login` (dueño) → `fly deploy` del gateway;
  - proyecto Vercel con variables;
  - clave S3 de Supabase y API key de Resend (las pega el dueño en Vercel);
  - verificación end-to-end en staging.

Fecha: 2026-11-12
Agente: Claude Opus 5.5 (auditoría + remediación P0 del núcleo operativo)

## Qué se hizo

1. **Auditoría de solo lectura del proyecto.** Encontró hallazgos P0, P1 y P2:
   - P0: flujo de viajes sin cancelación ni excepciones, `return;` silenciosos y carreras
     de concurrencia;
   - P1: sin RLS ni claves foráneas compuestas, cumplimiento enlazado por texto, estado de
     activos en texto libre, finanzas sin moneda, roles incoherentes;
   - P2: `actions.ts` monolítico, sin tests de integración con DB, crecimiento de alcance,
     documentación desincronizada.
2. **Remediación P0 (ADR-035).** Ver `docs/decisions/ADR-035-…` y `CURRENT_STATE.md`.

## Archivos clave nuevos

- `src/lib/domain/request-state-machine.ts` (+ test)
- `src/lib/server/request-actions.ts`: convertir, revisar (pedir información o rechazar) y
  acciones del cliente
- `src/lib/server/action-result.ts`, `src/components/ui/action-form.tsx`
- `prisma/migrations/20261112120000_trip_exceptions_and_request_reasons/` (aditiva)
- `tests/e2e/trip-exceptions.spec.ts`

## Contratos nuevos

- Las server actions de viaje, solicitud y evidencia devuelven `ActionResult` y se montan
  con `<ActionForm>`.
- Firma: `(tenantSlug, previous, formData)`.
- `confirmRequestAsTripAction` se movió a `request-actions.ts`.
- Botones nuevos:
  - en la tarjeta de viaje: "Aplicar excepcion";
  - en la tarjeta de solicitud: "Enviar";
  - en el portal: "Enviar respuesta", "Enviar borrador a operaciones", "Cancelar solicitud".
- Los botones existentes no cambiaron de nombre.

## Pendiente para la próxima sesión

- **Datos locales (hecho en la segunda parte de la sesión):**
  - el seed ahora refresca vencimientos de cumplimiento y fechas de contenedores al
    re-ejecutarse (antes `update: {}` los congelaba);
  - nuevo `pnpm e2e:cleanup` (dry-run por defecto, `--apply` borra): elimina viajes de
    tenants demo cuya solicitud no es del seed (`cargoDetails.demo`), con sus documentos,
    adjuntos, incidentes, recibos offline y objetos de MinIO;
  - aplicado: 295 viajes E2E borrados, quedan 10 + 5 del seed;
  - ClamAV local estaba detenido: `docker compose up -d clamav` (no está en `local:up`).
- **Pendiente:** paginar `/trips`; los E2E siguen sin limpiar lo que crean (correr
  `pnpm e2e:cleanup --apply` tras cada suite completa).
- **Helper `login` (hecho):** `tests/e2e/helpers/auth.ts` es el único helper; las specs
  nuevas deben importarlo. Suite completa 103/103 sin reintentos desde DB limpia.
- **P1 de la auditoría:**
  - RLS o claves foráneas compuestas;
  - enlaces por UUID;
  - enum de estado de activos;
  - ventana de conflicto basada en la duración y los horarios del conductor;
  - moneda en finanzas;
  - matriz de roles central.
- **Conductor declarando entrega fallida desde la PWA offline:** hoy solo operaciones.
- ADR-035 commiteado en `5787d15`. Seed y limpieza: sin commit al cierre.
