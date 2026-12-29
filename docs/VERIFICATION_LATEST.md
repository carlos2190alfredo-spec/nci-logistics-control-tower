# VERIFICATION LATEST

## 2026-12-29 — PR #67 en Production

| Verificación | Resultado |
|---|---|
| CI del PR en `b4274ac` (lint, tipos, pruebas, build, auditoría, E2E completa) | En verde |
| Respaldo de Neon | Verificado (`scheduled-2026-12-29_19-27-55`) |
| `pnpm db:precheck` de la rama en Neon | Falló antes de tocar nada: `column c.container_id does not exist` |
| `pnpm db:precheck` con la versión de `main` | «Se puede migrar», todo en 0 |
| `pnpm db:deploy` | 1 migración aplicada; tablas sin RLS: 0 |
| `/login`, liveness, `health?scope=core`, `/privacidad`, `/terminos` | 200 |
| Errores de ejecución en Vercel (20 min) | Ninguno |
| Uso con sesión en Production | No probado |
| Corrección de `db:precheck` | La prueba nueva reprodujo el error; con el arreglo, 15/15 de ese archivo, tipos y lint correctos |

## 2026-12-29 — Plataforma completa (rama `feat/plataforma-completa`)

| Verificación | Resultado |
|---|---|
| Sobre todo unido (`291fc7d`): cliente Prisma, `pnpm typecheck`, `pnpm lint`, `pnpm security:check` | Correctos |
| `pnpm test` | 3162/3162 |
| `pnpm db:seed` + `pnpm test:db` | 625/625 |
| `prisma migrate deploy` en base vacía, `migrate diff`, `pnpm db:precheck` local | Correctos, sin diferencias |
| E2E en `next dev`, antes de unir los arreglos de seguridad | 36/36 de las cambiadas; de las otras 194, 188 a la primera, 4 al reintentar y 2 fallos |
| Los 2 fallos | `ENSAYO-001` pasó al repetirla; `PSEARCH-002` falla porque el botón de desarrollo de Next tapa «Inicio» |
| Pantallas en el navegador | 39 de administrador, 14 de plataforma, conductor y portal vistas; despacho y operaciones solo con control automático |
| `pnpm build` y E2E completa sobre todo unido | Las corre la CI del PR |
| Nube, teléfono real y correo saliente | No probados |
| Primera CI del PR #67 | Fallaron 10 pruebas de base de datos: ese trabajo no tenía antivirus. Reproducido en local sin él (10 fallos) y con él (25/25 de esos dos archivos); se añadió ClamAV al trabajo |

## 2026-12-28 — PR #65 en Production

| Verificación | Resultado |
|---|---|
| CI del PR (lint, tipos, pruebas, build, auditoría, E2E) | En verde |
| Respaldo de Neon | Verificado (`scheduled-2026-12-28_20-21-17`) |
| `pnpm db:precheck` y `pnpm db:deploy` en Neon | «Se puede migrar»; tres migraciones; tablas sin RLS: 0 |
| `/login`, liveness, salud, `/privacidad`, `/terminos` | 200 |
| Errores de ejecución en Vercel (30 min) | Ninguno |
| Uso con sesión en Production | No probado |

## 2026-12-28 — Producto completo (rama `feat/producto-completo`)

| Verificación | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm security:check` | Correctos |
| `pnpm test` | 2947/2947 |
| `pnpm db:seed` + `pnpm test:db` | 471/471 |
| `prisma migrate diff`, `pnpm db:precheck` local | Sin diferencias; «Se puede migrar» |
| `pnpm build` | Correcto (2 avisos de Turbopack sobre rastreo de archivos) |
| Pantallas en `pnpm dev` (1440 y 390 px), datos de ejemplo | 18 sin errores de consola ni desbordes |
| Acciones en el navegador | Logotipo, correos, contacto, regla, foto de documento, incidencia, capacidad, texto legal y vista del auditor: correctas |
| Sin recorrer en pantalla | Crear o reiniciar la demostración, estado de suscripción, contenedor y carga peligrosa (solo pruebas automáticas) |
| E2E de Playwright | La corre la CI del PR |
| Neon y Production | No se tocaron |

## 2026-12-27 — Fusión y despliegue de #63 (con #62)

| Verificación | Resultado |
|---|---|
| CI de #63: dependencias, lint/tipos/pruebas/build, E2E de Playwright, Vercel | En verde |
| Respaldo de Neon | 3 archivos, sumas verificadas |
| `pnpm db:precheck` en Neon | «Se puede migrar» |
| `pnpm db:deploy` | 2 migraciones aplicadas; 0 tablas sin RLS; esquema al día |
| Vercel tras la fusión | Éxito |
| Production: `/login`, liveness, `health?scope=core` | 200 |
| Production con sesión iniciada | No se probó |

## 2026-12-27 — Pantallas que faltaban (rama `feat/pendientes-producto`)

| Verificación | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Correctos (el primer intento marcó un tipo en una prueba; corregido) |
| `pnpm test` | 2750/2751; la restante superó el tiempo por la carga, pasó sola y ahora tiene más margen |
| `pnpm db:seed` + `pnpm test:db` | 451/451 |
| `prisma migrate diff`, `pnpm db:precheck` local | Sin diferencias; «Se puede migrar» |
| Pantallas nuevas en `pnpm dev` (1440 px; portal también a 390 px) | 18 pantallas abiertas sin errores del servidor. Un aviso de hidratación en el detalle de contenedor apareció una vez y no se repitió |
| Acciones en el navegador, con datos de ejemplo | 13/13: corregir viaje, parada, foto, autorizaciones, contenedor, anular cargo, documento bloqueante, mantenimiento, carga peligrosa, marca, invitaciones, contraseña y límite de plan |
| Foto de operaciones | Con `IMAGE_CDR_RELEASE_WITHOUT_AV=true` queda disponible e interna; el cliente no la ve |
| Importar CSV y confirmar solicitud con duración | Solo pruebas automáticas; no se recorrieron en pantalla |
| E2E completa y build | Las corre la CI del PR |
| Neon | No se tocó |

## 2026-12-26 — Blindaje entre empresas (rama `fix/blindaje-datos`)

| Verificación | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Correctos |
| `pnpm test` | 2612/2612; repetida tras los últimos cambios, 2611/2612 y la restante pasó sola (superó el tiempo por la carga) |
| `pnpm prisma migrate deploy` en base local vacía | Todas aplicadas (la primera versión de la migración falló por un disparador repetido y se corrigió) |
| `prisma migrate diff` contra `schema.prisma` | Sin diferencias |
| `pnpm db:seed` + `pnpm test:db` | 431/431 |
| `pnpm db:precheck` sobre los datos de ejemplo | «Se puede migrar» |
| `EXPLAIN` de eventos por viaje (5000 viajes) | Usa `trip_events_trip_id_idx` (costo 262; antes 827) |
| Página de inicio en el navegador | No vista; la recorre la E2E de la CI |
| Neon | No se tocó |

## 2026-12-26 — Botón «Pasar al viaje» (FIN-05, misma rama)

| Verificación | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Correctos (antes de ampliar la prueba de navegador) |
| `pnpm test` | 2611/2612; la que falló superó el tiempo por la carga y pasó al repetirla sola |
| `pnpm db:seed` + `pnpm test:db` | 425/425 |
| E2E `CONT-001` en local | No se pudo: la computadora estaba saturada y el acceso superó el tiempo. La corre la CI |
| Pantalla | No vista |

## 2026-12-26 — Restos de la auditoría (rama `fix/pendientes-auditoria`)

Local, base temporal en 5433, sin antivirus (como el trabajo de la CI). La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Correctos |
| `pnpm test` | 2610/2610 |
| `pnpm db:seed` + `pnpm test:db` | 422/422 |
| Build y E2E | No se corrieron en local; los corre la CI del PR |
| Pantallas y PDF cambiados | No vistos |

## 2026-12-26 — Detalles menores del ensayo, rama `fix/detalles-ensayo`

| Verificación | Resultado |
|---|---|
| Lint, tipos, pruebas, build y Playwright en local | No ejecutadas (computadora muy cargada); las corre la CI del PR |
| Revisión visual de las listas de asignación y de la búsqueda | No hecha |

## 2026-12-26 — Ensayo local de la demostración, `main` `30e88c7`

Base local `nci_ensayo_main` (5433), build de producción. La nube no se tocó. Ensayo hecho por un subagente; la sesión principal contrastó con el código las frases de la guía y los pasos de la evidencia.

| Verificación | Resultado |
|---|---|
| Guion de la demostración, pasos 1 a 8 y 10, con cada rol | Correctos (foto cargada por archivo, señal simulada) |
| Paso 9, descargar POD | El clic inició la descarga; el archivo guardado no se vio. El PDF se revisó desde el almacenamiento local |
| Administrador asigna y aprueba; gerente de operaciones no registra la entrega | Correcto |
| Professional: Rentabilidad, Contenedores y los dos PDF | Correcto |
| Starter: funciones excluidas con candado; PDF 403 y exportaciones excluidas 404 | Correcto |
| Importar CSV, teléfono y cámara reales, nube | No probado |

## 2026-12-26 — PR #58 fusionado y migrado en Neon (sesión principal)

| Verificación | Resultado |
|---|---|
| CI del PR (lint/tipos/pruebas/build, auditoría de dependencias, Playwright E2E, Vercel) | En verde |
| Respaldo de Neon antes de migrar (`scheduled-2026-12-26_13-41-27`) | Verificado |
| `db:deploy --status` | Solo `20261226000000_plan_features` pendiente |
| Migración en Neon | Aplicada; 0 tablas sin RLS |
| Lectura posterior | 2 empresas, 20 filas `grant.*`, Starter con reportes PDF apagados |
| Production: `/login`, liveness, `health?scope=core` | 200 |
| Production con sesión iniciada | No se probó |

## 2026-12-26 — Funciones según el plan, rama `claude/planes-autz06` (ADR-084)

Base local `nci_planes` (5433), `APP_ENV=local`. La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `lint` y tipos | Correctos |
| `pnpm test` | 2610 de 2610 (166 archivos) |
| `pnpm security:check` | Todas pasan |
| Migración `20261226000000_plan_features` en `nci_planes` (`db:deploy`) | Aplicada; 0 tablas sin RLS |
| `pnpm test:db` | 422 de 422 (50 archivos; 10 nuevas en `plan-features.db.test.ts`) |
| Primera corrida de `test:db` con los planes aplicados | 17 fallos en 3 archivos de seguimiento y ubicación, que usaban empresas Starter; pasan a Professional |
| `pnpm build` | Correcto |
| Pruebas de navegador contra el build (11 archivos de lo tocado, con `plan-features.spec.ts` nuevo) | 56 de 56 |
| Capturas revisadas a 1440 y 390 px | Menú con candado, «no incluido en su plan», Configuración y app del conductor sin errores visibles |
| Suite completa de navegador | No ejecutada en local; la corre la CI del PR |

## 2026-12-25 — Matriz de permisos única, rama `claude/permisos-autz07-c23b28` (ADR-083)

2026-12-26, dato de la sesión principal: PR #57 fusionado (`27d36ec`) con las cinco comprobaciones en verde; Vercel en verde y `/login`, liveness y `health?scope=core` en 200; sin prueba con sesión en Production.

Base local `nci_permisos` (5433), `APP_ENV=local`. La nube no se tocó.

| Verificación | Resultado |
|---|---|
| Pruebas de roles contra el código **sin cambiar** (commit `8381f96`) | Pasan: entrada a páginas, API y acciones, cambios de estado, menú y tarjeta del viaje |
| Lista vieja de cada guarda contra los roles de su permiso nuevo (guion temporal, antes de los cambios aprobados) | 144 guardas, 0 diferencias |
| `lint` y tipos | Correctos |
| `pnpm test` | 2590 de 2590 (165 archivos) |
| `pnpm test:db` | 412 de 412 (49 archivos) |
| `pnpm build` | Correcto |
| Pruebas de navegador contra el build (14 archivos de lo tocado) | 57 de 57 |
| Navegador a mano: gerente de operaciones en «Recomendaciones» | Sin botón de activar ni de generar, con la nota; sin errores en la consola |
| Suite completa de navegador | No ejecutada en local; en la CI del PR 57 (`7ebb216`) pasó |
| CI del PR 57, primera corrida (`7ebb216`) | Falló `security:check`: seis reglas buscaban el nombre `requireTenantRole`. Pruebas unitarias (2590), lint y tipos en verde; el paso de build no llegó a correr |
| `security:check` tras actualizar esas reglas | Todas pasan en local |

## 2026-12-25 — Arreglos del ensayo, rama `claude/arreglos-demo` (desde `main` `f658e03`)

La máquina estaba muy cargada: en local solo se corrió la base de datos. La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `prisma migrate deploy` y `db:seed` en `nci_arreglos` (incluye `20261225210000_footer_text_accent`) | Correctos |
| `pnpm test:db` | 402 de 402 (48 archivos; 3 pruebas nuevas en `demo-fixes.db.test.ts`) |
| `lint`, tipos, `pnpm test`, `security:check`, `pnpm build` y pruebas de navegador | No ejecutados en local: los corre la CI del PR |
| CI del PR 56, primeras dos corridas (`47cbbbe`, `d3f345e`) | Lint, tipos, unitarias y build en verde; navegador 222 en verde y 1 fallo (`FIX-001`): el campo de archivo seguía `required` en pantalla y no dejaba enviar solo con la foto. Corregido después |
| Revisión a mano en el navegador | No hecha |

## 2026-12-25 — Un solo cobro para facturación y rentabilidad, rama `claude/unir-cobros-fin13` (desde `main` `2db844c`)

La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` y cliente de Prisma generado | Sin errores |
| `pnpm db:deploy` en `nci_cobros` (incluye `20261225200000_billing_line_from_rate_card`) | Aplicada; 0 tablas sin RLS y 0 privilegios de anon/authenticated |
| `prisma migrate diff` de la base contra `schema.prisma` | Sin diferencias |
| `pnpm storage:init`, `pnpm db:seed` | Correctos |
| `pnpm test:db` (con `main` del PR #54 unido; incluye las 8 de `billing-unified`) | 407 de 407, 48 archivos |
| `tsc`, `lint`, `pnpm test`, build y E2E en local | **No se ejecutaron** (carga de la máquina); las corre GitHub CI |
| GitHub CI, commit `080be0e` | Vercel falló: error de tipos en `billing-data.ts` (filtro sin tipo); corregido en `c7f881a` |
| GitHub CI, commit `af60fe7`: lint, tipos, unitarias y build | Correctos; `pnpm test` 2359 de 2359 |
| GitHub CI, commit `af60fe7`: E2E completa (incluye `BILL-003`) | 220 de 220 |
| GitHub CI, commit `af60fe7`: auditoría de dependencias y vista previa de Vercel | Correctas |

---

## 2026-12-25 — Ensayo de la demostración, rama `claude/ensayo-demo-local` (desde `main` `8809e41`)

Todo en local, base `nci_ensayo`, build de producción en el puerto 3100. La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `security:check`, `pnpm build` | Correctos |
| `pnpm test` | 2350 de 2350 |
| `pnpm test:db` | 391 de 391 |
| `demo-rehearsal.spec.ts` | 6 de 6. ENSAYO-001 a 005, ejecutadas contra el código anterior, fallan; 006 cubre algo que ya funcionaba |
| Specs de las pantallas tocadas (ocho archivos más `demo-rehearsal`, TZ=UTC) | 55 en verde, 1 inestable (`A11Y-005`, pasó al reintentar) y 2 fallos: `L7-001` y `L7-002` escriben a mano el origen del puerto 3000 |
| `offline-app.spec.ts` con ese origen cambiado a 3100 solo para la corrida | 11 de 11 |
| Recorrido de la guía a 1440 y 390 px (propietario, operaciones, despachador, conductor, portal, plataforma) | Consola y red sin errores; fallos hallados en `CURRENT_STATE.md` |
| Suite E2E completa y `security:audit` | No ejecutados en local: los corre la CI |

---

## 2026-12-25 — Tres pendientes técnicos, rama `claude/cierre-pendientes-s1` (desde `main` `8809e41`)

Todo en local, base `nci_s1`. La nube no se tocó. La máquina estaba muy cargada por otros proyectos.

| Verificación | Resultado |
|---|---|
| `login.spec.ts` sin `DATABASE_URL` exportada, antes del cambio | No arranca: `Environment variable not found: DATABASE_URL` |
| El mismo caso con el cambio (`next dev`) | 1 inestable: pasó al reintentar (primer intento con `next dev` recién arrancado) |
| Consola de la pantalla del conductor (`next dev`), antes / después | Aviso `getServerSnapshot` presente / ningún aviso ni error |
| `tsc --noEmit`, `lint`, `security:check`, `pnpm build` | Sin errores |
| `pnpm test` | 2350 de 2350 (4 nuevas). La primera corrida tuvo 1 fallo por plazo de 5 s (`CRON_SECRET`) con la máquina cargada |
| `pnpm test:db` | 399 de 399 (8 nuevas de cifras y «Reemplazado», con dos empresas) |
| La prueba de paridad con la zona de Panamá quitada de la consulta | Falla y señala la fecha |
| Página de cumplimiento con 50 000 documentos (mediana de 5, base local) | Lectura anterior 2,1 s; ahora cifras 0,1 s, primera página 0,2 s y última 0,3 s |
| E2E de cumplimiento, listados, módulos, navegación, conductor sin señal y login (build de producción, TZ=UTC, sin `DATABASE_URL` exportada) | 61 de 61 |
| E2E completa | No se corrió en local; la corre GitHub |

---

## 2026-12-25 — Menú único, portal y `.env.example`, rama `claude/demo-navegacion-portal` (desde `main` `11f489e`)

Todo en local, bases `nci_nav` y `nci_nav_e2e`. La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2346 de 2346 |
| `pnpm test:db` | 391 de 391 (9 nuevas de aislamiento de la búsqueda entre empresas y entre clientes) |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| `.env.example` copiado tal cual (solo cambia el nombre de la base): migrar, sembrar, `storage:init` | Correctos |
| Con esa misma copia, E2E de envíos del conductor, archivos y las nuevas (`next dev`) | 27 de 28; `PSEARCH-002` falló porque el botón flotante de Next tapa «Inicio»; pasa sobre el build |
| E2E completa sin variables vacías (build de producción, TZ=UTC) | 211 en verde, 1 inestable (`TENANT-ADMIN-E2E-003`, pasó al reintentar; 6 de 6 repetida sin reintentos) y 1 fallo: `route-driver-recommendation` encontraba «Viajes activos» también en el menú |
| Esa suite con el selector acotado al contenido | 7 de 7 (la suite completa no se repitió en local) |
| CI del PR #52 en `999b235` | Todo en verde; en el navegador 212 pasan y `PSEARCH-002` falló una vez y pasó al reintentar |
| Causa: toque antes de que React retire la copia oculta del streaming (sonda contra el build) | Sin esperar, 2 de 25 no desplazan; esperando, 50 de 50 desplazan |
| `portal-search` esperando al streaming, repetida 4 veces sin reintentos | 8 de 8 |
| Navegador a 1440 y 390 px, ocho cuentas, antes y después | Sin desbordes; en la consola solo el aviso previo de la pantalla del conductor (`getServerSnapshot`) |

---

## 2026-12-24 — Auditoría en la transacción, purga y prueba intermitente, rama `claude/pendientes-tecnicos` (desde `main` `879588d`)

Todo en local, bases `nci_tx` y `nci_tx_e2e`. La nube no se tocó.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2336 de 2336 |
| `pnpm test:db` | 382 de 382 (10 nuevas de reversión y 1 de purga) |
| `pnpm test:db` con `connection_limit=1`, como en la nube | 379 de 382; los 3 fallos son de `references.db.test.ts` (dos usan dos conexiones por diseño; la otra, sola, pasa) |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| La prueba guardiana con un `tx` quitado a propósito | Falla y señala la llamada |
| `ATTACHMENT-E2E-004` reproducido fuera de la app (200 conexiones inactivas ~6 s) | 3, 2 y 16 `read ECONNRESET`; con `maxRetries: 1`, 0 |
| E2E completa, primera corrida | 17 fallos por el `.env.local` de esta sesión (`ALLOWED_ORIGINS=""` → 403), no por el código |
| E2E completa sin variables vacías (build de producción, TZ=UTC) | 207 en verde y 2 inestables: `PORTAL-001` y `TRK-001` no recibieron el correo a tiempo (`ETIMEDOUT` del Mailpit local) y pasaron al reintentar |
| Esas dos suites repetidas sin reintentos | 5 de 5 |

---

## 2026-12-24 — El seed respeta las entregas, rama `claude/seed-respeta-entregas` (desde `main` `b022cad`)

| Verificación | Resultado |
|---|---|
| Seed anterior sobre una base local con una entrega en `TR-0006` | El viaje vuelve a «Llegada al destino» con la entrega sin revisar |
| Seed corregido sobre el mismo caso | El viaje sigue en «Evidencia enviada» |
| Pruebas nuevas de `demo-evidence.db.test.ts` antes de implementar | 4 fallan |
| `tsc --noEmit`, `eslint` | Sin errores |
| `pnpm test` / `pnpm test:db` | 2298 de 2298 / 337 de 337 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| `demo-delivery.spec.ts` sobre una base recién sembrada | 2 de 2 |
| E2E completa | No se corrió en local; la corre GitHub (ver el PR) |
| Nube | Solo lectura (migraciones al día, clave del autenticador correcta, almacén responde). Sin sembrar |
| Con `main` `25abf66` (PR #49) traído: `tsc`, `eslint`, `pnpm build`, seguridad | Correctos |
| Con `main` `25abf66`: `pnpm test` / `pnpm test:db` | 2329 de 2329 / 371 de 371 |

---

## 2026-12-24 — SEG-08 con `main` `b022cad` (PR #48) traído a la rama

Todo en local, sin tocar la nube. Sin reescribir la historia: fusión normal; solo chocaron los documentos de cierre.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2329 de 2329 (tres corridas seguidas) |
| `pnpm test:db` | 367 de 367 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa, `next start` en UTC, base recién sembrada | **209 de 209**, sin reintentos (15,0 min); incluye `demo-delivery.spec.ts` (aprobar la entrega y descargar el PDF) y `recent-identity.spec.ts` |
| No verificado | Neon, staging y Production; la siembra contra la nube; un teléfono real |

La primera corrida de `pnpm test` tuvo 3 fallos en `identity-dialog.dom.test.ts`, con el equipo muy cargado: la carga en diferido de la ventana superaba las esperas. Se reprodujo simulando una carga lenta, se corrigió en la prueba y volvió a pasar.

---

## 2026-12-24 — Confirmar identidad antes de acciones delicadas, rama `feat/seg-08-revalidacion` (ADR-078)

Todo en local (bases propias `nci_seg08` y `nci_seg08_e2e`), sin tocar la nube. Base: `origin/main` `1f823ab`.

| Verificación | Resultado |
|---|---|
| `tests/db/recent-identity.db.test.ts` antes del cambio | 29 de 34 fallan (la acción se ejecuta sin confirmar) |
| Las mismas después | 34 de 34 |
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2325 de 2325 |
| `pnpm test:db` | 361 de 361 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa local, `next start` en UTC | **207 de 207**, sin reintentos (12,1 min); incluye las 4 nuevas de `recent-identity.spec.ts` |
| Vista de la ventana | Capturas a 1280 y 375 px |
| No verificado | Neon, staging y Production; un teléfono real; huella física (se usó el autenticador virtual de Chromium) |

`pnpm test:db` no lo ejecuta la integración continua; en CI vigilan `recent-identity.test.ts` e `identity-dialog.dom.test.ts`.

---

## 2026-12-24 — Datos de demostración para la entrega completa, rama `claude/demo-entrega-completa` (con `main` `1f823ab`)

Todo en local (bases propias `nci_demo` y `nci_demo_e2e`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Recorrido nuevo (`demo-delivery.spec.ts`) con el seed anterior | Falla: sin foto no se puede aprobar, firma SVG y sin documentos |
| `demo-evidence.test.ts` y `demo-evidence.db.test.ts` antes de implementar | No cargan: el módulo no existe |
| Prueba del pie de la firma antes de corregirlo | Falla (termina en dos puntos) |
| Seed sobre una base sembrada con la versión anterior | Cambia la firma a PNG y añade foto y PDF |
| Seed repetido | Las mismas filas e ids |
| Seed con el almacén caído y después levantado | Primero falla con el motivo; después completa |
| PDF de `TR-0007` revisado a la vista | Firma completa dentro de su recuadro |
| `tsc --noEmit`, `eslint` | Sin errores |
| `pnpm test` | 2298 de 2298 |
| `pnpm test:db` | 333 de 333 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa contra `next start` en UTC, base recién sembrada | 205 de 205 |
| CI y E2E de GitHub | Ver el PR |
| No verificado | La siembra contra Neon y R2; la demostración de la nube sigue como estaba |

---

## 2026-12-24 — Código TOTP de un solo uso, rama `feat/totp-un-solo-uso` (ADR-076)

Actualización posterior (dato de la sesión principal, no comprobado aquí): PR #46 fusionado y desplegado; migración aplicada en Neon el 2026-12-24.

Todo en local (bases propias), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| 10 pruebas de BD nuevas antes del cambio | 7 fallan (entran 8 peticiones simultáneas; 4 activaciones crean 4 juegos de códigos) |
| Las mismas después | 10 de 10 |
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2285 de 2285 |
| `pnpm test:db` | 300 de 300 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| Primera E2E completa local, `next start` en UTC | 183 pasan, 3 inestables, **3 fallan**, 10 no corren. Carga de la máquina hasta 206 (12 núcleos). `SEC-AUTH-005` (nueva) pasa; ningún fallo es en el acceso |
| Plan de Neon (`docs/MERGE_PLAN_ADR076.md`) | Ensayado en local, no en Neon |
| Con `main` `26e3e16` traído (`f19c668`): `lint`, `tsc`, `build`, `security:check` | Correctos |
| `pnpm test` / `pnpm test:db` sobre `f19c668` | 2294 de 2294 / 318 de 318 |
| E2E completa repetida, `next start` en UTC, `f19c668`, servidor de esta rama | **201 de 201**, sin reintentos ni inestables (11,2 min) |
| CI y E2E de GitHub sobre `f19c668` (PR #46) | 5 de 5 en verde; no ejecutan `pnpm test:db` |
| No verificado | Neon, staging y Production; un teléfono real con su aplicación de códigos |

La primera E2E es anterior a traer `main`; se repitió con la máquina libre (carga 13 al arrancar).

Después se trajo `main` `9ec435d` (PR #47), merge `e8c0cec`; solo chocaron documentos. Sobre `e8c0cec`: `lint`, `tsc`,
`build`, `security:check` y `security:audit` correctos; `pnpm test` 2294 de 2294; `pnpm test:db` 327 de 327; E2E completa
contra `next start` en UTC **203 de 203**, sin reintentos (14,1 min).

---

## 2026-12-24 — Listados paginados y pruebas E2E intermitentes, rama `feat/paginar-listados-e2e-estables` (con `main` `26e3e16`)

Todo en local (bases propias `nci_paginas` y `nci_paginas_full`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| 9 pruebas de BD de paginación antes de escribir el código | 9 fallan |
| Pruebas anteriores con la condición forzada (firma bajo la cabecera, envío lento, registro lento del service worker, auditoría lenta) | Fallan: `E2E-FLOW-001`, `PWA-E2E-002`, `PWA-E2E-003`, `SVC-KM-001`, `SVC-KM-002` |
| Pruebas corregidas con la misma condición | Pasan (la de auditoría lenta, repetida con la versión final) |
| `service-workflow` y `pwa-photo-sync` ×6, sin reintentos (antes de traer `main`) | 102 de 102 |
| `service-workflow` ×3, sin reintentos (con `main` traído) | 12 de 12 |
| `service-due-km` ×6, sin reintentos | 18 de 18 (una corrección anterior mía agotaba el tiempo en `SVC-KM-002`; arreglada antes de esta corrida) |
| `tsc --noEmit`, `eslint` | Sin errores |
| `pnpm test` | 2294 de 2294 |
| `pnpm test:db` | 317 de 317 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa contra `next start` en UTC, sin reintentos | 202 de 202 |
| CI y E2E de GitHub | Ver el PR |
| No verificado | Los listados paginados en la nube y en un teléfono real |

---

## 2026-12-23 — Foto para aprobar y mensajes revisados (ADR-077), rama `claude/pod-foto-liberada-mensaje-incidente`

Todo en local (bases propias `nci_pod` y `nci_pod_e2e`), sin tocar la nube. Con `main` en `74b5787` (PR #44) traído.

| Verificación | Resultado |
|---|---|
| Pruebas nuevas antes de implementar | Fallan: 11 de 18 de base de datos (las otras 7 fijan lo que no cambia) y 8 unitarias |
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2294 de 2294 |
| `pnpm test:db` | 308 de 308 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa contra `next start` en UTC | 200 de 200, sin reintentos ni inestables |
| Capturas en escritorio y ancho de teléfono | Aviso de no aprobable y vista «Por revisar», revisadas |
| CI y E2E de GitHub | Ver el PR (CI no ejecuta `pnpm test:db`) |
| No verificado | Staging y Production; un teléfono real; foto real retenida por el antivirus |

Una primera E2E completa falló (101 pasan, 49 fallan) por ejecutar `next start` sin `APP_ENV=local`; se repitió con el
entorno que usa CI. Antes del resultado final, una prueba unitaria de salud (`health-cache`) falló una vez por tiempo con
la máquina cargada y pasó sola.

---

## 2026-12-23 — Fusiones y despliegue del día (`main` `49697fa`)

| Verificación | Resultado | Fuente |
|---|---|---|
| Fusiones de #33, #35 a #41, #38 y #34 en `main`; sin PR abiertos | Confirmado en Git y GitHub | Esta sesión |
| Respaldos de Neon `scheduled-2026-12-23_23-44-04` y `scheduled-2026-12-24_00-09-41` | Verificados | Sesión principal |
| Migraciones `20261223060000_passkeys` y `20261223045502_live_location` en Neon con `nci_app` | Aplicadas; tablas con ese dueño; 0 sin RLS; 0 fallidas | Sesión principal |
| Vercel; `/login`, liveness y `health?scope=core` | `success`; 200 | Sesión principal |
| Comprobantes aprobados en la ventana sin firma | 0 | Sesión principal |
| Huella con la cuenta del dueño en Production | Funcionó, según el dueño («Sí, funcionó»); aparato y navegador no indicados | Sesión principal |
| Pantalla del conductor con sesión y teléfono real | **No probado** | — |

Lo marcado como «Sesión principal» no se verificó al escribir este documento. Este cambio es solo de documentación: no se ejecutaron pruebas locales.

---

## 2026-12-23 — Ubicación en vivo del conductor, rama `feat/ubicacion-en-vivo`

Todo en local (base propia `nci_vivo`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Pruebas nuevas antes de construir | Fallan (módulo inexistente) |
| 8 pruebas de BD de los hallazgos de la revisión, antes de corregir | 8 fallan |
| `tsc --noEmit`, `eslint src tests` | Sin errores |
| `pnpm test` | 2263 de 2263 |
| `pnpm test:db` | 227 de 227 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa contra `next start` en UTC | 186 de 186, sin reintentos |
| CI y E2E de GitHub | Ver el PR |
| Con `main` `81e2548` traído | E2E completa en local 196 de 196 sobre `b26f9bb` (también `lint`, `tsc`, `build`, `security:check`; `pnpm test` 2274 de 2274; `pnpm test:db` 266 de 266). `81e2548` se trajo después y lo verifica GitHub |
| Con `main` `3785f1e` (#36) traído | `lint`, `tsc`, `build`, `security:check`, `security:audit` correctos; `pnpm test` 2283 de 2283; `pnpm test:db` 279 de 279 (con una prueba nueva: el cambio de conductor en ruta no mezcla posiciones); E2E completa local 197 de 197; CI y E2E de GitHub verdes |
| No verificado | Traccar Client y la pantalla del conductor en un teléfono real; texto legal; staging y Production |

---

## 2026-12-23 — Huella o llave de acceso, rama `feat/llaves-webauthn` (con `main` `9bc3e9d`)

Todo en local (base propia `nci_llaves`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Pruebas unitarias y de BD nuevas antes de construir | Fallan (módulo inexistente) |
| Pruebas de los hallazgos de la revisión, antes de corregir | La llave que revivía: falla |
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2260 de 2260 |
| `pnpm test:db` | 243 de 243 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa contra `next start` en UTC | 184 pasan y 2 inestables que pasan al reintentar (`A11Y-005`, `PWA-E2E-002`; máquina muy cargada). Solas y sin reintentos: 2 de 2 |
| CI y E2E de GitHub | Verdes antes de traer `main` `b26f9bb` |
| Con `main` `b26f9bb` traído | `lint`, `tsc`, `build`, `security:check` correctos; `pnpm test` 2265 de 2265; `pnpm test:db` 257 de 257. E2E no repetida en local: la corre GitHub |
| Con `main` `40bbe85` traído (#36 y #43) | `lint`, `tsc`, `build`, `security:check`, `security:audit` correctos; `pnpm test` 2274 de 2274; `pnpm test:db` 269 de 269; E2E completa local 197 de 197 |
| No verificado | Huella o llave física; staging y Production |

---

## 2026-12-23 — PR #36 al día con `main` en `f014560` (PR #42, Neon y R2)

El #42 solo trae guiones (`scripts/neon/`) y documentos; `src`, `tests`, `prisma` y las dependencias no cambian.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2272 de 2272 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| `test:db` y E2E en local | No se repitieron (258 y 196 de 196 con el mismo código); los corre GitHub |

---

## 2026-12-23 — PR #36 al día con `main` en `81e2548` (PR #39 y #41)

Chocaban solo los cuatro documentos; se conservan todas las entradas.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2272 de 2272 |
| `pnpm test:db` | 258 de 258 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa local, `next start` en UTC | 196 de 196 (10,4 min), sin reintentos |
| No verificado | Staging, Production, un teléfono físico |
| Migración | No hay |

---

## 2026-12-23 — PR #36 al día con `main` en `1e1ecc4` (PR #37 y #40)

Chocaban solo los cuatro documentos; se conservan todas las entradas.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2271 de 2271 |
| `pnpm test:db` | 256 de 256 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa local, `next start` en UTC | 196 de 196 (10,8 min), sin reintentos y sin el aviso `signature embed failed` |
| No verificado | Staging, Production, un teléfono físico |
| Migración | No hay |

---

## 2026-12-23 — PR #36: aviso del incidente tardío, con `main` en `170115a` (PR #35 fusionado)

| Verificación | Resultado |
|---|---|
| Prueba de base del incidente tardío contra el código anterior | Falla (no se creaba el aviso); con el cambio pasa |
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2266 de 2266 |
| `pnpm test:db` | 256 de 256 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| Fusión de `main` (`170115a`) | Sin cambios de archivos: el #35 ya estaba en la rama |
| E2E completa local, primera corrida | 189 bien, 1 inestable (`PWA-E2E-003`, pasó al reintentar) y 1 fallo (`MAINT-LEGACY-001` buscaba su viaje en la primera página; la demo local tenía 29 activos) |
| E2E completa local tras abrir ese viaje con `?viaje=`, `next start` en UTC | 191 de 191 (12,1 min), sin reintentos |
| No verificado | Staging, Production, un teléfono físico |
| Migración | No hay |

---

## 2026-12-23 — PR #36 al día con `main` (`9bc3e9d`) y con el PR #35

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2266 de 2266 |
| `pnpm test:db` | 256 de 256 |
| Relevo mientras el anterior sube la evidencia (prueba de base nueva) | Sin la guarda el envío movía el viaje y la prueba falla; con ella pasa |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| E2E completa local, `next start` en UTC | 191 de 191 (16,5 min) |
| Migración | No hay |

---

## 2026-12-23 — Incidentes en cola del conductor anterior (ADR-072, punto 8), PR #36

| Verificación | Resultado |
|---|---|
| Prueba de base del incidente tardío contra el código anterior | Falla (se rechazaba); con el cambio pasa |
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2260 de 2260 |
| `pnpm test:db` | 230 de 230 |
| Navegador `RUTA-001`: incidente sin señal, relevo, vuelve la señal | Pasa |
| Prueba de «documento vencido» de #36 | Dependía de la hora (fallaba después de la 1:00 de Panamá); corregida |
| No verificado | Staging, Production, un teléfono físico |
| Migración | No hay |

---

## 2026-12-23 — Cambio de unidad o conductor en ruta (ADR-072), rama `claude/reasignar-en-ruta`

Todo en local (base propia `nci_viajes`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2260 de 2260 |
| `pnpm test:db` | 228 de 228 (8 nuevas en `reassign-in-route.db.test.ts`; la función no existía antes) |
| Navegador `RUTA-001` contra `next start` en UTC | Pasa: cambio con motivo, el anterior deja de ver el viaje, el nuevo lo ve y la foto tomada antes entra marcada |
| `security:check` en una copia de trabajo con `node_modules` enlazado | Todo pasa salvo «sin errores de tipos», que ahí no puede ejecutar `pnpm`; `tsc` directo sin errores |
| E2E completa local, `next start` en UTC | 191 de 191 (10,6 min) |
| GitHub (PR #36) | 5 de 5 checks en verde sobre el último commit de código |
| No verificado | Cola de fotos real de un teléfono que recupera señal después del cambio (se prueba la ruta de subida), staging, Production |
| Migración | No hay |

---

## 2026-12-23 — Neon y R2 en Production

Ejecutado: conteos por tabla iguales tras restaurar; 2 archivos verificados por SHA-256; en la app publicada salud `scope=core` 200, inicio de sesión, descarga desde R2 y cron (`job_runs` en Neon, 401 sin clave); respaldo programado y restauración de prueba. No ejecutado: subida desde la interfaz publicada.

## 2026-12-23 — Guion de regeneración de comprobantes, rama `claude/regenerar-pod`

Todo en local, sin tocar la nube. Desde `main` `57075bc`.

| Verificación | Resultado |
|---|---|
| Prueba unitaria de firma dibujada sin el arreglo del #40 | Falla; con el arreglo pasa |
| `tests/db/pod-regeneration.db.test.ts` (almacenamiento en memoria) | Pasa: lista sin escribir, regenera solo los afectados, copia y auditoría |
| `pnpm pod:regenerate` contra la base local y MinIO | Encontró 1 comprobante real sin firma, `--apply` lo regeneró y al listar de nuevo salió correcto |
| `--apply` con una base no local sin `--confirm-host` | Se niega |
| `lint`, `tsc --noEmit` | Sin errores |
| `pnpm test` / `pnpm test:db` | 2259 de 2259 / 246 de 246 |
| E2E completa | No se repitió en local; la corre GitHub |
| No verificado | Ejecución contra Production o staging; cuántos comprobantes hay afectados allí |

---

## 2026-12-23 — Seguridad registra incidencias (ADR-070), rama `claude/seguridad-reporta-incidencias`

Todo en local (base `nci_pend`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Dos pruebas de base nuevas contra el código anterior | 2 de 2 fallan; con el cambio pasan |
| E2E completa contra `next start` en UTC, sobre `9bc3e9d` | 184 pasan y 1 inestable que pasa al reintentar (`SVC-KM-002`, sin relación) |
| Con `main` (`170115a`) traído: `lint`, `tsc --noEmit` | Sin errores |
| `pnpm test` | 2258 de 2258 |
| `pnpm test:db` | 246 de 246 |
| E2E sobre la fusión | No se repitió en local; la corre GitHub |
| Migración | No hay |

El registro de esa E2E muestra `signature embed failed` al generar el POD. No es de este cambio; se revisa aparte.

PR #37 al día con `main` (`7e60d89`): `lint` y `tsc` sin errores, `pnpm test` 2263 de 2263, `pnpm test:db` 245 de 245.

---

## 2026-12-23 — Comprobante de entrega sin firma, rama `claude/firma-en-pod`

Todo en local (base `nci_pend`), sin tocar la nube. Desde `main` `170115a`.

| Verificación | Resultado |
|---|---|
| `EVIDENCE-001` ampliada contra `main`, app compilada | Falla: el POD no lleva la firma (`m.readFileSync is not a function`) |
| La misma con el arreglo | `evidence-review.spec.ts` 4 de 4, sin el aviso `signature embed failed` |
| `lint`, `tsc --noEmit` | Sin errores |
| `pnpm test` | 2258 de 2258 |
| `pnpm test:db` | 245 de 245 |
| E2E completa | No se repitió en local; la corre GitHub |
| Migración | No hay |
| No verificado | Cuántos comprobantes de Production quedaron sin firma |

---

## 2026-12-23 — D9: ver el viaje sin señal (ADR-071), rama `claude/conductor-sin-senal`

Todo en local (base `nci_pend`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| E2E `D9-001` contra el código anterior | Falla: no se guarda ninguna copia |
| `offline-driver-view.spec.ts` y `offline-app.spec.ts` contra `next start` en UTC | 16 de 16 |
| `tsc --noEmit`, `lint`, `security:check` | Correctos |
| `pnpm test` | 2257 de 2257 |
| Pantalla a 375 px | Sin desbordamiento ni errores; fecha como en el resto de la app |
| E2E completa y base de datos | No se repitieron en local; las corre GitHub sobre el PR |
| No verificado | Teléfono real, app instalada, Staging, Production |

La prueba reabre la app descargando la pestaña (`about:blank`) o recargando: Playwright no simula la falta de señal para el service worker en una pestaña nueva.

---

## 2026-12-23 — PR #35 al día con `main` (`9bc3e9d`, PR #33)

| Verificación | Resultado |
|---|---|
| Choques (acciones, costo de mantenimiento, documentos) | Resueltos conservando ambos cambios |
| `tsc --noEmit`, `lint` | Correctos |
| `pnpm test` | 2258 de 2258 |
| `pnpm test:db` | 245 de 245 |
| GitHub (PR #35) | 5 de 5 checks en verde sobre la fusión |
| E2E completa local | 191 de 191 (16,5 min), sobre `claude/reasignar-en-ruta`, que incluye esta rama |

La primera E2E local tras la fusión dio 187 pasadas, 1 fallo y 3 sin correr: `trip-exceptions.spec.ts` esperaba sus
viajes en la primera página y, con 19 activos previos en la demo local, caían en la segunda. Era la prueba, no el
producto: ahora abre cada viaje con `?viaje=`.

---

## 2026-12-23 — Viajes activos paginados e ids manipulados (ADR-069), rama `claude/viajes-activos-paginados`

Todo en local (base propia `nci_viajes`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Cuatro pruebas de navegador de paginación contra el código anterior | 4 de 4 fallan; con el cambio pasan |
| Seis pruebas de base de ids manipulados contra el código anterior | 6 de 6 fallan; con el cambio pasan |
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2252 de 2252 |
| `pnpm test:db` | 220 de 220 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| Consulta de la lista con 500 viajes abiertos | 96 ms y 637 kB antes; 26 ms y 26 kB por página (capa de datos, no la pantalla completa) |
| E2E completa local, `next start` en UTC | 191 de 191, corrida sobre `claude/reasignar-en-ruta`, que incluye estos commits |
| GitHub (PR #35) | 5 de 5 checks en verde sobre el último commit de código |
| Migración | No hay |

---

## 2026-12-23 — Pendientes de la auditoría (ADR-070), rama `claude/pendientes-cierre`

Todo en local (base `nci_pend`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Pruebas nuevas contra el código anterior | Permisos y evidencia: 8 de 9 fallan (la novena, CR-03, falla al revertir solo ese arreglo). Dinero: 8 de 8. PDF y CSV: 5. Cuenta, permisos, búsquedas y topes: 8 de 8. Firma dañada: se cuelga. Rutas demo: fallan |
| `lint`, `tsc --noEmit` | Sin errores |
| `pnpm test` | 2258 de 2258 |
| `pnpm test:db` | 232 de 232 |
| `security:check`, `security:audit` | Correctos (10 avisos aceptados, 0 sin excepción) |
| `pnpm build` y E2E completa contra `next start` en UTC | 185 de 185 (12,2 min). Un primer intento no llegó a correr por falta de variables locales |
| Migración | No hay |
| No verificado | Staging, Production, teléfono real, envío real de correo |

PR #32 (lote 10): fusionado (`6de6aa8`) y desplegado según la sesión principal (Vercel success; `/login`, liveness y `health?scope=core` 200; `health` 503 por antivirus). No se repitió aquí.

---

## 2026-12-13 — PR #32 al día con `main` (`da8f33a`, incluye el lote 9)

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `lint`, `pnpm build` | Correctos |
| `pnpm test` | 2252 de 2252. Una corrida anterior con la máquina cargada falló una prueba de caché de salud por tiempo (5,5 s); sola pasa 7 de 7 |
| `pnpm test:db` | 207 de 207. La primera corrida falló la prueba del identificador «pod» por una empresa que dejó en la base local la comparación con el código anterior; borrada, y la prueba ahora cuenta antes y después |
| E2E completa local | No se repitió; la corre GitHub sobre el commit subido |
| No verificado | Despliegue del PR #31, staging, Production |

---

## 2026-12-13 — Lote 10: accesibilidad y detalles, rama `fase5/lote10-accesibilidad`

Todo en local (base `nci_audit`) y en GitHub Actions, sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Seis pruebas de accesibilidad contra el código anterior | 6 de 6 fallan |
| Tres pruebas de flujo con base y cuatro unitarias contra el código anterior | Fallan (3 de 3 y 4 archivos de 4) |
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test:db` | 198 de 198 |
| `security:check`, `security:audit`, `pnpm build` | Correctos (10 avisos aceptados, 0 sin excepción) |
| Migración | No hay |
| E2E completa local, primera corrida | Inválida: Docker se cerró a mitad y la base dejó de responder |
| E2E completa local, segunda corrida (máquina cargada) | 183 pasan y 2 fallan: `HIST6-001` (403 en un POD antiguo, defecto de la primera versión de CR-05, corregido) y `STREAM-DUP-001` (supera los 30 s) |
| Repetición local de POD, evidencia, flujo de servicio y streaming | 16 pasan; `STREAM-DUP-001` vuelve a superar el tiempo con carga 20 |
| GitHub sobre `319e54e` | CI, auditoría de dependencias y E2E completa pasan, `STREAM-DUP-001` incluida |
| No verificado | Lectores de pantalla reales, teléfono físico, staging, Production |

---

## 2026-12-13 — Lote 9: copiloto e integraciones (ADR-068), rama `fase5/lote9-ia-integraciones`

Todo en local (base `nci_audit`), proveedor de IA simulado, sin tocar la nube y sin costo.

| Verificación | Resultado |
|---|---|
| Nueve pruebas del copiloto con base contra el código anterior | 9 de 9 fallan |
| Pruebas unitarias nuevas contra el código anterior | 4 de 5 fallan (la quinta describe el caso permitido) |
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2249 de 2249 |
| `pnpm test:db` | 204 de 204 |
| `pnpm build`, `security:check`, `security:audit` | Correctos (76 comprobaciones; 10 avisos aceptados, 0 sin excepción) |
| Migración | No hay |
| E2E completa contra `next start` en UTC, máquina muy cargada (23 min) | 169 pasan, 3 fallan, 1 con reintento, 6 sin correr por los fallos |
| Repetición de los cuatro archivos afectados | 32 pasan; `STREAM-DUP-001` pasa al reintento; `HAZ-001` falla |
| `HAZ-001` | La prueba pulsaba «Avanzar estado» antes de que la pantalla reflejara la aprobación. Con la espera añadida, su archivo 7 de 7. El lote no cambia ese código |
| No verificado | DeepSeek real, staging, Production |

---

## 2026-12-13 — Fusión del PR #30, migración y despliegue

Comprobado por esta sesión en GitHub:

| Verificación | Resultado |
|---|---|
| CI, E2E y auditoría de dependencias del PR sobre `a61adad` | En verde |
| Fusión | `9a15d6793712077b487feb8a5f1f1b8024ef74e3`, 2026-12-13 22:44 UTC |
| CI y E2E de `main` sobre `9a15d67` | En curso al registrar: sin resultado |

Informado por la sesión principal, que lo ejecutó (no repetido aquí):

| Verificación | Resultado |
|---|---|
| Respaldo previo `backups/2026-12-13_22-42-50` | Cifrado, verificado y restaurado en local: 76 tablas |
| Migración en la nube | Aplicada: 2 índices únicos, 4 disparadores, 4 restricciones; sin pendientes |
| RLS y privilegios | 76/76 tablas con RLS; 0 privilegios de `anon`/`authenticated` |
| Production | Vercel `success`; `/login`, `liveness` y `health?scope=core` 200; `health` 503 (antivirus); CSP con clave por petición |
| Service worker | Registrado en Chromium sin errores (caché `nci-lct-v5`) |
| No verificado | Acceso con MFA en Production (lo prueba el dueño) |

---

## 2026-12-13 — Lote 8: operación en la nube y defensa en profundidad (ADR-067), rama `fase5/lote8-operacion`

Todo en local (base `nci_audit`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Nueve pruebas de carreras contra el código anterior | 9 de 9 fallan |
| Diez pruebas de la base antes de la migración | 10 de 10 fallan |
| Seis pruebas de alertas, correo, archivos y token contra el código anterior | 6 de 6 fallan |
| Clave MFA y auditoría (unitarias) antes de corregir | 4 fallan |
| Dos pruebas de CSP contra el build anterior | 2 de 2 fallan |
| Publicar archivo (CR-04) y correo de hito (INT-12) contra el código anterior | Fallan |
| Copia externa, sonda `scope=core` y aviso de respaldo atrasado | Pruebas nuevas; la función no existía antes |
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2242 de 2242 |
| `pnpm test:db` | 195 de 195 |
| `pnpm build` | Correcto |
| `security:check`, `security:audit` | Pasan (10 avisos aceptados, 0 sin excepción) |
| `prisma migrate diff` contra la base migrada | Sin diferencias |
| `db:precheck` local | 0 filas en las 20 comprobaciones |
| E2E completa contra `next start` en UTC, última corrida | 179: 178 a la primera y 1 con reintento (copia oculta del streaming en una prueba del PDF financiero; estabilizada después, su archivo 10 de 10) |
| E2E completa, corrida anterior | `STREAM-DUP-001` superó los 30 s con la máquina muy cargada; después pasó 3 de 3 sola y en la última corrida. Con la misma carga, el build sin la CSP nueva tarda lo mismo (23,7–24,7 s frente a 24,1–25,5 s) |
| Ensayo de copia externa contra el MinIO local | Subir, releer, bajar, base restaurada (76 tablas) y 51 archivos |
| CI del commit `e4cd3f8` | **No corrió**: `ci.yml` y `e2e.yml` no se podían leer (un nombre de paso con «: » sin comillas). Corregido y vigilado por `scripts/lib/workflows.test.ts` (fallaba en los dos) |
| Pasos de CI en copia limpia, sin `.env.local` y con base vacía | Migración, lint, tipos, 2244 unitarias, `security:check`, build, `security:audit` y semilla dos veces: correctos |
| `db:precheck` en la nube (solo lectura, autorizado) | 0 filas en las 20 comprobaciones; a la vista 30 líneas financieras, 1 tarifa, 2 órdenes, 0 cargos, 10 conductores y 16 viajes |
| No verificado | R2 real, correo real de alertas, monitor externo, tarea `launchd`, restaurar sobre un proyecto nuevo, clave MFA de Vercel, nada desplegado ni migrado en staging ni Production |

---

## 2026-12-13 — Fusión del PR #29 y despliegue

Comprobado por esta sesión en GitHub:

| Verificación | Resultado |
|---|---|
| Checks del PR #29 sobre `f56ea0a` | 5 de 5 pasan |
| Fusión | `ed92e496823b4344829bf8d7df53eb3c66136ad4`, 2026-12-13 20:38 UTC; mismo contenido que la rama |
| Despliegue del commit (estado de Vercel) | `success` — «Deployment has completed» |
| CI y E2E de `main` sobre `ed92e49` | En verde (comprobado después del registro) |
| No verificado | Nada en Production (tampoco `/api/version`), teléfono real, app instalada, aviso de versión entre dos despliegues |

---

## 2026-12-13 — Lote 7: sin conexión y app instalada (ADR-066), rama `fase5/lote7-sin-conexion`

Todo en local (base `nci_audit`), sin tocar la nube.

| Verificación | Resultado |
|---|---|
| Nueve pruebas de navegador contra el código anterior | 9 de 9 fallan |
| Tres pruebas de base de datos contra el código anterior | 3 de 3 fallan |
| `L7-011` (segundo toque antes de releer) antes de su corrección | Falla |
| `tsc --noEmit`, `lint` | Sin errores |
| `pnpm test` | 2223 de 2223 |
| `pnpm test:db` | 166 de 166 |
| `pnpm build` | Correcto |
| `security:check`, `security:audit` | Pasan (10 avisos aceptados, 0 sin excepción) |
| E2E completa contra `next start` en UTC, sobre el código final | 177 de 177 |
| No verificado | Teléfono real, app instalada, dos despliegues reales para el aviso de versión, nada en Vercel |
| No reproducido | El fallo que la auditoría sospechaba en UI-02 |
| Sin prueba contra el código anterior | `L7-010` (sesión vencida), escrita después de corregir |

Durante la corrida completa apareció un defecto en `E2E-FLOW-001`: entre la confirmación de un paso y la relectura de la pantalla, el botón del conductor volvía a ofrecer el paso ya hecho. Corregido y fijado con `L7-011`.

---

## 2026-12-13 — Fusión del PR #28 y despliegue

Comprobado por esta sesión en GitHub:

| Verificación | Resultado |
|---|---|
| Checks del PR #28 sobre `2e9992b` | 5 de 5 pasan |
| Fusión | `641ad3ae2ec8e6e527594fccda18a69827ae1f4e`, 2026-12-13 12:06 UTC; mismo contenido que la rama |
| Despliegue del commit (estado de Vercel) | `success` — «Deployment has completed» |
| CI y E2E de `main` sobre `641ad3a` | Ambos en verde (comprobado el 2026-12-13 en GitHub) |

Informado por la sesión principal (no repetido aquí):

| Verificación | Resultado |
|---|---|
| Production después | `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido) |
| No verificado | Pantallas del lote con sesión en Production; teléfono real |

---

## 2026-12-13 — Migración de ADR-065 en la nube (PR #28, sin fusionar)

Aprobada por el dueño en el chat («Sí, aplíquela»). Ejecutada por esta sesión contra la única base en la nube.

| Verificación | Resultado |
|---|---|
| Respaldo `backups/2026-12-13_11-52-19` (carpeta principal, ignorada por git) | Cifrado, suma verificada y restaurado en local: 76 tablas, 2 tenants, 16 viajes |
| Pendientes antes de aplicar | Solo `20261213000000_service_type_container_data` |
| `pnpm db:deploy` | Aplicada; después, esquema al día |
| Solo lectura después | Columna `requires_container_data` NOT NULL, por omisión `false`; marcados solo los 2 servicios `CONTAINER`; `FUEL` y `SPECIAL` sin marcar; RLS 75/75; 0 privilegios `anon`/`authenticated` |
| Production después (`nci-logistics-control-tower.vercel.app`, código anterior) | `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (igual que el registro anterior, antivirus) |
| No verificado | Pantallas con sesión en Production y en la vista previa del PR; teléfono real |

---

## 2026-12-13 — Lote 6: portal y operación diaria (ADR-065) — rama `fase5/lote6-portal`

Con la base, el almacén S3, ClamAV y el correo locales. Nada de la nube.

| Verificación | Resultado |
|---|---|
| Pruebas nuevas contra el código anterior | Fallan: 6 de navegador de la primera parte y 5 de la segunda; las unitarias nuevas fallan o no tienen módulo que importar |
| `pnpm lint`, `tsc --noEmit`, `pnpm build` | Pasan (el build da 2 avisos de Turbopack, igual que antes del cambio) |
| `pnpm test` / `pnpm test:db` | 2214 y 163 pruebas pasan |
| `pnpm security:audit` / `pnpm security:check` | Pasan |
| Migración `20261213000000_service_type_container_data` | Aplicada con `prisma migrate deploy` en la base local; esquema sin diferencias |
| E2E completa contra `next start` con `TZ=UTC` | **166 pasan, 0 fallan, 0 intermitentes** (9,9 min) |
| Corridas completas anteriores de este lote (sin las cuatro partes) | 1.ª: 158 pasan, `TRK-001` falla, 1 intermitente; 2.ª: 161 pasan |
| Pantallas nuevas | Vistas en capturas locales: incidencia, reprogramar, confirmación de cancelar y portal sin contenedor |
| No verificado | La migración y las pantallas en la nube; teléfono real |

`TRK-001` falló una vez en la primera corrida (tras «Sí, revocar» no se envió el formulario). No se reprodujo en 6 repeticiones sola ni en las dos corridas completas siguientes; la causa no está determinada.

---

## 2026-12-13 — Migración, fusión del PR #27 y Production

Comprobado por esta sesión en GitHub:

| Verificación | Resultado |
|---|---|
| Checks del PR #27 | 5 de 5 pasan |
| Fusión | `4e65308e128428d0dbf0d3e775c5fa9bf5bc350a`, 2026-12-13 06:56 UTC; mismo contenido que la rama (`d20c6d2`) |
| Despliegue del commit (estado de Vercel) | `success` — «Deployment has completed» |
| CI y E2E de `main` sobre `4e65308` | Ambos en verde (comprobado el 2026-12-13 en GitHub) |

Informado por la sesión principal, que lo ejecutó con aprobación del dueño (no repetido aquí):

| Verificación | Resultado |
|---|---|
| Respaldo `backups/2026-12-13_06-55-14` | Cifrado, verificado y restaurado en local: 76 tablas, 2 tenants, 16 viajes |
| Migración `20261212200000_container_free_days` en Supabase | Aplicada; 2 columnas anulables; sin migraciones pendientes |
| Solo lectura después | RLS 75/75; 0 privilegios `anon`/`authenticated` |
| Production después | `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido) |
| No verificado | Pantallas del lote con sesión en Production; teléfono real |

---

## 2026-12-12 — Lote 5: cumplimiento, contenedores y fechas (ADR-064) — rama `fase5/lote5-cumplimiento`

Con la base, el almacén S3, ClamAV y el correo locales. Nada de la nube.

| Verificación | Resultado |
|---|---|
| Pruebas nuevas contra el código anterior | Las 7 de navegador fallan; las unitarias nuevas fallan o no tienen módulo que importar |
| `pnpm lint`, `tsc --noEmit`, `pnpm build` | Pasan (el build da 2 avisos de Turbopack, igual que antes del cambio) |
| `pnpm test` / `pnpm test:db` | 2163 y 163 pruebas pasan |
| `pnpm security:audit` / `pnpm security:check` | Pasan |
| Migración `20261212200000_container_free_days` | Aplicada con `prisma migrate deploy` en la base local; esquema sin diferencias |
| E2E completa contra `next start` con `TZ=UTC` | **153 pasan, 0 fallan** (8,1 min) |
| `scripts/list-pending-documents.ts` en la base local | 0 documentos sin verificar |
| Documentos en la nube (2026-12-13, transacción de solo lectura, ejecutada por la sesión principal con autorización del dueño) | 12, solo en empresas demo; 0 «Pendiente»; 2 vencidos que bloquean; 2 vencidos sin bloqueo; 8 vigentes |
| No verificado | La migración y las pantallas en la nube; regla de conteo de días con terminal y naviera; teléfono real |

---

## 2026-12-12 — Fusión del PR #26 y Production

| Verificación | Resultado |
|---|---|
| Checks del PR #26 | 5 de 5 en `SUCCESS` (lint/tipos/unitarias/build, E2E, auditoría de dependencias, Vercel, comentarios) |
| Fusión | `4d35ae7089bdfcec1a62214d9b01c81b0d471d23`, 2026-12-12 21:38 UTC |
| Despliegue del commit (estado de Vercel) | `success` — «Deployment has completed» |
| Production, solo lectura | `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido) |
| Migración en la nube | Aplicada y comprobada antes de la fusión (sección siguiente) |
| CI y E2E de `main` sobre `4d35ae7` | `success` (comprobado el 2026-12-12 al trabajar el lote 5) |
| No verificado | Con sesión en Production: montos con centavos, anulación, «Listos para facturar», exportación CSV y PDF |

---

## 2026-12-12 — Migración `20261212170000_financial_entry_void` en Supabase (aprobada por el dueño)

| Verificación | Resultado |
|---|---|
| Respaldo (`pg_dump`, origen `aws-1-us-east-1.pooler.supabase.com`) | 303,6 KB cifrado; `backup:verify` correcto |
| Restauración de prueba en Postgres local desechable | 76 tablas; users 8, tenants 2, trips 16 |
| `db:deploy --status` antes | Solo faltaba `20261212170000_financial_entry_void` |
| `db:deploy` y `--status` después | Aplicada; «Database schema is up to date!» |
| Solo lectura después | 3 columnas nuevas, anulables; RLS 75/75 tablas (sin `_prisma_migrations`); 0 privilegios `anon`/`authenticated`; 30 líneas financieras, 0 anuladas |
| Production después (código anterior) | `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido) |
| No verificado | Rentabilidad con sesión en Production; el PR #26 sin fusionar |

---

## 2026-12-12 — Lote 4 (parte): dinero y facturación (ADR-063) — rama `fase5/lote4-dinero`

Con la base, el almacén S3, ClamAV y el correo locales. Nada de la nube.

| Verificación | Resultado |
|---|---|
| `pnpm lint`, `tsc --noEmit`, `pnpm build` | Pasan |
| `pnpm test` / `pnpm test:db` | 2143 y 163 pruebas pasan |
| Migración `20261212170000_financial_entry_void` | Aplicada con `prisma migrate deploy` en la base local |
| E2E completa contra `next start` con `TZ=UTC` | **146 pasan, 0 fallan** (7,7 min) |
| Rojo antes del arreglo | FIN-01: E2E MONEY-001 falla sin `step` y pasa con él. FIN-03: la prueba de BD devolvía `[]` en lugar del viaje pendiente. FIN-02 es función nueva |
| No verificado | Paginación de «Listos para facturar» y rechazo 422 del CSV en navegador; contenido del PDF tras anular (sale de la misma consulta que la pantalla); CI del PR; staging y Production |

---

## 2026-12-12 — PR #25 fusionado (`9fb6ecc`) — solo lectura

| Verificación | Resultado |
|---|---|
| CI del PR #25 (`86ed75a`) | 5/5 en verde: Lint/Typecheck/Test/Build, Playwright E2E, Dependency audit, Vercel, Vercel Preview Comments |
| CI y E2E de `main` en `9fb6ecc` | Los dos en verde |
| Despliegue de Production | `dpl_4qkxkVbNExgXvfMoVztXDsrvnPe8` READY, commit `9fb6ecc` |
| Production, sin sesión | `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido) |
| No verificado | Las correcciones de ADR-062 usadas en Production con sesión (botón del conductor, firma, fotos); staging |

---

## 2026-12-12 — Lote 3 (parte): conductor y prueba de entrega (ADR-062) — rama `fase5/lote3-conductor`

Sobre `origin/main` `c1a251a`, con la base, el almacén S3, ClamAV y el correo locales. Nada de la nube.

| Verificación | Resultado |
|---|---|
| `pnpm lint`, `tsc --noEmit`, `pnpm build` | Pasan |
| `pnpm test` / `pnpm test:db` | 2141 y 159 pruebas pasan |
| E2E completa contra `next start` con `TZ=UTC` | **144 pasan, 0 fallan** (6,9 min). La primera corrida: 140 pasan y 1 falla (formulario vaciado tras un rechazo), corregido |
| Cobertura E2E nueva | COD-01 (dos toques seguidos), COD-04 (sin firma se rechaza y se conserva lo escrito) y COD-03 (pregunta y respuesta visibles) |
| No verificado | COD-05 y CR-01 solo con pruebas unitarias (no E2E); el botón «Reintentar» no se vio en navegador; CI del PR; nube |

---

## 2026-12-12 — PR #23 (lote 2) y #24 fusionados: Production en solo lectura

| Verificación | Resultado |
|---|---|
| CI del PR #23 en `6f99ca1` (tras fusionar `main`) | 5/5 en verde: Lint/Typecheck/Test/Build, Playwright E2E, Dependency audit, Vercel, Vercel Preview Comments |
| Production tras fusionar (`c1a251a`) | `dpl_Dq4Rv7X6eQTfv6ETnwWpTeXgnLyX` READY; `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido) |
| No verificado | Pantallas nuevas con sesión en Production (consentimiento de IA, correo de soporte); staging |

---

## 2026-12-11 — Lote 2: cuentas, alta de empresa y consentimiento (ADR-061) — rama `fase5/lote2-cuentas`

Sobre `origin/main` `0104cd5`, con la base, el almacén S3, ClamAV y el correo locales. Nada de la nube.

| Verificación | Resultado |
|---|---|
| `pnpm lint`, `tsc --noEmit` | Limpios |
| `pnpm test` | 117 archivos y 2123 pruebas pasan |
| `pnpm test:db` | 22 archivos y 159 pruebas pasan (incluye el ataque SEG-01 y los límites de login) |
| `pnpm build` | Pasa |
| E2E completa contra `next start` con `TZ=UTC` | **143 pasan, 0 fallan** (6,7 min; registro en `docs/audit/evidence/lote2/e2e-prod-utc.log`, sin versionar) |
| `pnpm security:audit` / `pnpm security:check` | 10 avisos aceptados con excepción vigente, 0 sin excepción; verificaciones locales pasan |
| No verificado | Pantallas nuevas (consentimiento de IA, correo de soporte en Configuración, aviso de propietario rechazado) solo por E2E existente y tipos: no se recorrieron a mano ni hay prueba E2E propia; CI del PR; nube (staging y Production) |

## 2026-12-12 — Duplicados intermitentes de la E2E (rama `fix/driver-duplicate-render`)

Sobre `origin/main` `0104cd5`, base, almacén S3 y correo locales; `next start` con `TZ=UTC`, `APP_ENV=local`.

| Verificación | Resultado |
|---|---|
| Reproducción (60 a 120 cargas de `/driver` con un observador desde el primer byte) | Dos `#contenido-principal` en 16/60 y 40/120 ejecuciones; ninguna con dos copias **visibles** |
| `pnpm lint`, `pnpm typecheck`, `pnpm security:check` | Limpios |
| `pnpm test` / `pnpm test:db` | 2104 pruebas (113 archivos) / 153 pruebas (20 archivos) pasan |
| E2E completa contra `next start` | **144 pasan, 0 fallan, 0 intermitentes** (7,2 min); incluye `STREAM-DUP-001` |
| No verificado | Que el arreglo elimine el fallo en CI (era intermitente); otros specs sin la espera |

---

## 2026-12-11 — Build de producción en CI (ADR-060) — rama `fase5/lote1-build-produccion`

Sobre `origin/main` `3b7610c`, con la base, el almacén S3, ClamAV y el correo locales.

| Verificación | Resultado |
|---|---|
| `pnpm lint`, `tsc --noEmit` | Limpios |
| `pnpm test` / `pnpm test:db` | 113 archivos y 2104 pruebas; 20 archivos y 153 pruebas pasan |
| `pnpm build` sin el parche de certificados | Pasa (la fuente ya no se descarga) |
| E2E completa contra `next start` con `TZ=UTC` | **143 pasan, 0 fallan, 0 intermitentes** (6,7 min). Antes, contra el build de 16.2.10: 12 fallaron y 29 no se ejecutaron |
| `pnpm security:audit` (pnpm 9 y 11) | 10 avisos HIGH/CRITICAL, todos con excepción vigente; 0 sin excepción |
| CI del PR #22 | Lint/Typecheck/Test/Build (1 min 46 s), auditoría de dependencias (25 s), Playwright E2E sobre `next start` (9 min 9 s) y Vercel en verde |
| Production tras fusionar (`0104cd5`) | `dpl_6AtnDicZ…` READY; `/login` 200 e `/api/internal/liveness` 200; `/api/internal/health` 503 (antivirus, fallo ya conocido); el HTML de `/login` no referencia fuentes de Google |
| No verificado | Pantallas con sesión en Production (repintado tras guardar) y staging |

---

## 2026-12-11 — PR #21 fusionado (preparación de la demostración)

| Verificación | Resultado |
|---|---|
| CI del PR en `7d3922a` | Lint/Typecheck/Test/Build, Playwright E2E, auditoría de dependencias y Vercel en verde |
| `main` `9d3777d` frente a la rama | Sin diferencias |
| Production | `dpl_CUJ939XS…` READY; `/login` y liveness 200; `/api/internal/health` 503 (log `health.degraded` con `checks: "clamav"`; fallo ya conocido) |
| No verificado | Pantallas con sesión en Production, correo real y teléfono físico |

---

## 2026-12-11 — Preparación de la demostración — rama `fase4/demo-listo` (antes de fusionar)

Sobre `origin/main` `ceeb149`, con la base, el almacén S3, ClamAV y el correo locales.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `pnpm lint` | Limpios |
| `pnpm test` / `pnpm test:db` | 112 y 20 archivos pasan |
| `pnpm security:check`, `pnpm build` | Pasan |
| E2E completa | **140 pasan, 2 intermitentes y 1 fallo** (21,2 min). El fallo, `TRK-002`, agotó 300 s al abrir la app del conductor, con el correo local sin responder (`ETIMEDOUT`) y el equipo cargado. Repetidas solas, `TRK-001` y `TRK-002` pasan (2/2). La otra intermitente es `route-driver-recommendation` (texto duplicado) |
| Auditoría de pantallas (antes de los textos) | 136 mediciones en 4 anchos: todas 200, sin desbordes, errores de consola ni controles sin nombre |
| Web publicada sin sesión | `/`, `/login` y liveness 200; sin credenciales de ejemplo; health 503 (antivirus); `/privacidad` 404 |
| No verificado | Recorrido con sesión en la nube, envío real de correo, teléfono físico |

---

## 2026-12-08 — PR #20 fusionado (POD en el portal)

| Verificación | Resultado |
|---|---|
| CI del PR en `96d2155` | Lint/Typecheck/Test/Build, Playwright E2E, auditoría de dependencias y Vercel en verde |
| `main` `64550a5` frente a la rama | Sin diferencias |
| Production | `dpl_BzJwdPFv…` READY; `/login` y liveness 200; la ruta de documentos sin sesión redirige a `/login` (307); `/api/internal/health` 503 (log `health.degraded` con `checks: "clamav"`; fallo ya conocido) |
| No verificado | Descargar el POD con sesión de cliente en Production |

---

## 2026-12-07 — POD en «Documentos autorizados» — rama `fase4/pod-portal` (antes de fusionar)

Verificado sobre `origin/main` `83fdf0d`, con la base, el almacén S3 y ClamAV locales.

| Verificación | Resultado |
|---|---|
| `EVIDENCE-004` antes del arreglo | Falla: 403 en lugar de 303 |
| `tsc --noEmit`, `pnpm lint` | Limpios |
| `pnpm test` / `pnpm test:db` | 2097 y 153 pruebas pasan |
| `pnpm security:check`, `pnpm build` | Pasan |
| E2E completa | 142 pasan y 1 intermitente (`route-driver-recommendation`, «operations insights page loads», superó los 30 s y pasó al reintento); 0 fallos, 19,4 min |
| No verificado | CI de GitHub, Preview y Production; clic en un navegador real sobre el enlace (la prueba pide la misma URL del enlace y descarga el PDF) |

---

## 2026-12-07 — PR #19 fusionado (ADR-059)

| Verificación | Resultado |
|---|---|
| CI del PR en `b1eedf7` | Lint/Typecheck/Test/Build, Playwright E2E, auditoría de dependencias y Vercel en verde |
| `main` `4e741c7` frente a la rama | Sin diferencias |
| Production | `dpl_7H8naDw5…` READY; `/login` y liveness 200; la ruta de evidencia sin sesión redirige a `/login` (307); `/api/internal/health` 503 (log `health.degraded` con `checks: "clamav"`; fallo ya conocido) |
| No verificado | «Ver foto», «Descargar» y la firma con sesión en Production |

---

## 2026-12-07 — Ver la evidencia antes de aprobar (ADR-059) — rama `fase4/ver-evidencia` (antes de fusionar)

Verificado sobre `origin/main` `52095c9`, con la base, el almacén S3 y ClamAV locales.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `eslint . --max-warnings=0 --ignore-pattern '.claude/**'` | Limpios (sin ignorar `.claude/`, el lint falla por las copias de trabajo de otras sesiones) |
| `pnpm test` | 111 archivos, 2087 pruebas pasan |
| `pnpm test:db` | 20 archivos, 153 pruebas pasan |
| `pnpm security:check`, `pnpm build` | Pasan |
| E2E completa | 141 pasan, 0 fallos, 11,6 min; incluye el nuevo `evidence-review.spec.ts` (EVIDENCE-001/002/003) |
| Mutaciones | Quitar el filtro por empresa rompe EVIDENCE-003; abrir el permiso a `tenant.view` rompe EVIDENCE-002; código restaurado |
| Capturas de la tarjeta | Escritorio y 375 px, sin desborde horizontal |
| Hallazgo previo (prueba temporal, borrada) | Portal: `GET documents/<POD>` responde 403 «Archivo pendiente de clasificación»; `GET proof/<viaje>` responde 303 |
| No verificado | CI de GitHub, Preview y Production; teléfono físico; abrir un PDF subido por el conductor como evidencia |

---

## 2026-12-07 — PR #18 fusionado (ADR-057)

| Verificación | Resultado |
|---|---|
| CI del PR en `eb750b1` | Lint/Typecheck/Test/Build, Playwright E2E, auditoría de dependencias y Vercel en verde |
| `main` `5edbdae` frente a la rama | Sin diferencias |
| Production | `dpl_6RT25SbR…` READY; `/login` y liveness 200; sin registros `error` ni `fatal` del despliegue en la revisión hecha minutos después |
| No verificado | Los botones con sesión en Production; que abran Google Maps o Waze en un teléfono físico |

---

## 2026-12-07 — PR #17 fusionado (ADR-058)

| Verificación | Resultado |
|---|---|
| CI del PR en `ce6560c` | Lint/Typecheck/Test/Build, Playwright E2E, auditoría de dependencias y Vercel en verde |
| `main` `c521348` frente a la rama | Sin diferencias |
| Nube antes de fusionar (solo lectura) | 2 empresas demo, 16 viajes con ETA +4 h; ninguna empresa real |
| Production | `dpl_A8Agdw…` READY; `/login`, liveness y un enlace de seguimiento inventado responden 200; sin errores de runtime en los últimos 15 min; `/api/internal/health` 503 (log `health.degraded` con `checks: "clamav"`; fallo ya conocido) |
| PR #18 con `main` fusionado (conflictos solo en documentos) | `tsc`, `lint`, `security:check` y 2094 unitarias pasan |
| No verificado | Las pantallas nuevas con sesión en Production |

---

## 2026-12-06 — Enlaces Google Maps / Waze y ADR-057 (rama `fase4/rutas-ubicacion`, antes de fusionar el PR #18)

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `pnpm lint` | Limpios |
| `pnpm test` | 111 archivos, 2083 pruebas pasan (nuevas: `navigation-links.test.ts`, caso del módulo en `modules.test.ts`) |
| `pnpm test:db` | 20 archivos, 153 pruebas pasan |
| `pnpm security:check`, `pnpm build` (`APP_ENV=local`) | Pasan |
| E2E completa, 1.ª corrida (137) | **105 pasan, 10 fallan, 1 intermitente, 21 sin ejecutar; 48,3 min.** Varios fallos eran rutas existentes respondiendo 404 en el servidor de desarrollo; `NAV-001` pasó |
| E2E, 2.ª corrida tras borrar `.next` y `test-results`: los 9 archivos con fallos o cambios | 57 pasan, 0 fallan (6,4 min). Incluye `NAV-001`, `TRK-002` y `E2E-FLOW-001` |
| Antes del commit (repetido) | `tsc --noEmit`, `pnpm lint`, `pnpm test` (2083) y `pnpm security:check` pasan |
| No verificado | Una corrida completa limpia de una sola vez (la hace el CI del PR; resultado en GitHub); la causa exacta de los 404 (hipótesis: `next dev` sobre la salida de `next build`); que los enlaces abran las apps en un teléfono físico; aspecto de los botones en pantalla; precios marcados [E] o [NV] en la investigación |

---

## 2026-12-06 — Sin ETA inventada ni mapa demo (ADR-058) — fusionado (PR #17)

Verificado sobre `main` `63cd84e`, con `.env.local` local.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `pnpm lint` | Limpios |
| `pnpm test` | 111 archivos, 2084 pruebas pasan (nuevo `trip-eta-actions.test.ts`) |
| `pnpm test:db` | 20 archivos, 153 pruebas pasan |
| `pnpm security:check`, `pnpm build` | Pasan |
| E2E completa | 136 pasan, 2 intermitentes que pasan al reintento, 0 fallan; 18,1 min. Intermitentes: `panama-modules.spec.ts:42` (ya conocido) y `PHASE-001` (`page.goto` de `/trips` superó 120 s en el servidor de desarrollo). Incluye el nuevo `trip-eta-demo-map.spec.ts` (ETA-001 y ETA-002) |
| Capturas de la tarjeta de viaje (escritorio y 375 px) | Formulario legible, sin desborde horizontal a 375 px |
| SQL de limpieza del ADR | Probado en la base local en transacción revertida |
| Staging (solo lectura, `BEGIN TRANSACTION READ ONLY`) | 2 empresas, ambas demo: 11 y 5 viajes, los 16 con ETA +4 h; 0 viajes de empresas reales. Sin cambios |
| No verificado | Las pantallas nuevas en Preview o Production |

---

## 2026-12-06 — Aviso PWA y objetivos táctiles — fusionado (PR #16)

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, eslint de los archivos tocados | Limpios |
| `pnpm test` | 110 archivos, 2073 pruebas pasan |
| `pnpm build` | Compila |
| Maqueta con el CSS compilado (HTML estático con las mismas clases) | 375 px: aviso termina en y=752, barra empieza en y=755, botones 70×44 y 44×44. 820 px: aviso termina en 940, barra en 943. 1280 px: barra oculta, aviso abajo a la derecha |
| No verificado | E2E y `test:db` locales (sin base local en marcha; los corre el CI); aspecto en Production y en teléfono físico; el aviso real depende de `beforeinstallprompt` (solo Chrome/Android) |

---

## 2026-12-06 — Rediseño responsive, navegación y búsqueda (ADR-056) — fusionado (PR #15, `f31ca31`)

Verificado sobre `main` `df3c6fd` (ADR-055 ya fusionado), con `.env.local` local.

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `pnpm lint` | Limpios |
| `pnpm test` | 110 archivos, 2073 pruebas pasan (nuevas: `global-search.test.ts`, caso de `shortLabel` en `tenant-nav.test.ts`) |
| `pnpm test:db` | 20 archivos, 153 pruebas pasan (nuevo `global-search.db.test.ts`, 5: aciertos del propio tenant, aislamiento entre tenants con ids ajenos, cerrado → historial, permisos por rol, consulta corta y comodines) |
| `pnpm security:check` | Todas las verificaciones pasan |
| `pnpm build` | Compila |
| E2E completa (corrida única, puerto 3000 con el código del worktree) | 134 pasan, 2 intermitentes que pasan al reintento, 0 fallan; 14,5 min. Intermitentes: `panama-modules.spec.ts:42` (el enlace «Reporte PDF» aparece duplicado por el streaming: mismo patrón ya visto en ADR-055) y `AI-E2E-002` (`page.goto` con `ERR_ABORTED`) |
| Auditoría repetible (`scripts/ui-audit.ts`, 116 páginas × 4 anchos, perfiles propietario, despachador, conductor y portal) | Después: 0 páginas con desborde horizontal (antes: 7 pantallas a 375 px, hasta 528 px de exceso), 0 controles sin nombre, 0 errores de consola. A 375 px queda 1 de 29 páginas con algún objetivo táctil menor de 40 px; en 768/1440/1920 px quedan controles de 32–38 px (puntero fino, densidad compacta a propósito) |
| Navegador (capturas revisadas) | Conductores e historial apilados en móvil, tablero, cabecera del conductor, diálogo de búsqueda, cajón «Más» |
| `/trips` en `next build` + `next start` | 0,43–0,49 s, pero 1,55 MB de HTML con 34 viajes activos (la lentitud de 7–13 s era solo del modo desarrollo) |
| No verificado | Perfil de plataforma con sesión (la cuenta demo tiene MFA); aspecto en Production y en dispositivos físicos; lector de pantalla real con el combobox de búsqueda y la barra inferior; barra inferior/búsqueda para portal y plataforma (no existen) |

Nota: la primera E2E se lanzó sin cargar `.env.local` y falló en `global-setup` por falta de `DATABASE_URL`; los resultados de arriba son de la segunda corrida, única. El `pnpm dev` de la carpeta principal (puerto 3000) se detuvo antes, con el visto bueno de la sesión que lo lanzó.

## 2026-12-05 — Hallazgos de interfaz (ADR-055) — fusionado (PR #14, `df3c6fd`)

| Verificación | Resultado |
|---|---|
| `tsc --noEmit`, `eslint` | Limpios |
| `pnpm test` | 109 archivos, 2068 pruebas pasan (incluye `src/lib/utils.test.ts`, 4 nuevas; 15 expectativas de texto actualizadas) |
| `pnpm test:db` | 19 archivos, 148 pruebas pasan |
| `pnpm security:check` | Todas las verificaciones pasan |
| `pnpm build` | Compila |
| E2E completa (corrida única) | 134 pasan, 2 intermitentes que pasan al reintento (`TENANT-ADMIN-E2E-001`: duplicado por streaming; `TRK-002`: `reload` con `ERR_FAILED`), 0 fallan; 17,1 min |
| Revisión independiente | 0 altos; 1 media (bloque de archivos mostraba intentos viejos rechazados → corregido: solo se muestran si no hay un reintento disponible), 1 baja (2 pruebas negativas vacías por la tilde → corregidas), 1 cosmética (palabras sueltas → parte corregida) |
| No verificado | Aspecto visual del bloque «Archivos de la evidencia sin liberar» en navegador (sin prueba que deje un archivo en cuarentena en la UI); precarga medida en Production (solo se quitó el `prefetch`); la carga pegada de «Asignar»/«Avanzar» |

Nota: una primera tanda de E2E se invalidó porque dos corridas se solaparon contra la misma base; los resultados de arriba son de una corrida única posterior.

## 2026-12-05 — Reconstrucción de imágenes (ADR-054) — fusionada (PR #13, `836bab1`)

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `pnpm lint`, `security:check`, `pnpm build` | Pasan; sharp queda incluido en el empaquetado de la ruta de subida (`.nft.json`); el lockfile trae los binarios de Linux |
| `pnpm test` | 2064 pasan en 108 archivos (nuevos `image-cdr.test.ts` con sharp real: EXIF/GPS, ICC, políglota, texto PNG, CRC inválido, animación, orientación, 4 096 px, 16 MP, formato distinto al declarado, SVG, sharp no disponible, interruptor; `photo-sync-engine.test.ts`: un rechazo 400 no se reintenta) |
| `pnpm test:db` (BD y MinIO locales) | 148 pasan en 19 archivos (nuevo `file-cdr.db.test.ts`, 13: interruptor apagado/«1», imagen liberada reconstruida, PDF nunca, imagen rota, fallo de liberación en la subida = pendiente, tamaño publicado, carrera de dos procesos, antivirus activo manda, cron con 26 PDF más viejos y un solo ping, imagen rota en el cron cuenta como fallida) |
| Mutaciones | Detectadas las 9: liberar cualquier tipo, publicar el original, sin «imágenes primero», insistir con PDF, interruptor laxo, no reconstruir en la subida (E2E), toma sin condición, error crudo en la liberación, ping sin memorizar |
| E2E | `image-cdr.spec.ts` 2/2 (subida real por la API del conductor en Next con ClamAV local); con `service-workflow`, `file-security`, `pwa-photo-sync`, `offline-sync`: 37 pasan + 1 intermitente. `service-workflow` (copia oculta del streaming, línea 175, antes del paso de subida) se endureció: 8 de 9 corridas sin reintentos pasan; la falla restante no quedó registrada |
| Navegador | Página pública con el texto corregido (captura local) |
| Revisión independiente | Sin vía para publicar sin antivirus algo que no escribió sharp; 1 alto, 4 medios y 5 bajos corregidos (ver ADR-054) |
| CI de GitHub y Production | 5/5 verde en el PR #13 (incluye Playwright E2E); Production `dpl_4JFbrz9Z…` READY, `/login` y liveness 200; health 503 solo por `clamav` (`image_cdr` sano en Vercel, leído en el log `health.degraded`) |
| No verificado | liberación sin antivirus en la nube (interruptor apagado); E2E con el interruptor encendido; fotos reales de teléfonos |

### Encendido del interruptor (2026-12-05, OK del dueño)

| Verificación | Resultado |
| --- | --- |
| Variable en Vercel | `IMAGE_CDR_RELEASE_WITHOUT_AV` = `true`, tipo texto, destinos Production y Preview (leída de vuelta con la API de Vercel) |
| Redespliegue | Production `dpl_99eFobUS…` desde `35f3f50` (mismo código; solo toma la variable) READY con el alias de producción; `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 con log `health.degraded` `checks: "clamav"` (`image_cdr` sano en el despliegue nuevo) |
| No verificado | primera liberación real en la nube: no hay sesión de conductor en Production ni acceso SQL a staging desde esta sesión (Supabase respondió «permission denied»); se verá en la próxima foto subida o en el cron de las 09:00 UTC |

### Recorrido con sesión en Production (2026-12-05 por la noche, Chrome, `owner@panatruck.local` de staging)

| Paso | Resultado |
| --- | --- |
| Acceso con contraseña + MFA | Correcto (los pegó el dueño; el código sale de `SEED_TOTP_SECRET`) |
| Pantallas Resumen, Viajes, Clientes, Flota, Rentabilidad, Configuración | Cargan con datos y sin errores de consola |
| Nuevo viaje → asignar → avanzar hasta «Entrega en curso» | Correcto: TR-0011 creado, asignado (VH-1/EQ-1/DR-1) y avanzado 9 estados; cada acción se guardó |
| Evidencia de entrega con foto JPEG (con EXIF de prueba) desde la pantalla del conductor, como propietario | «Evidencia y firma enviadas»; la evidencia pasa a «Enviada» con el nombre del archivo |
| Aprobar evidencia y generar POD | Correcto: «Aprobada» y aparece `PANATRUCK-DEMO-TR-0011-pod.pdf` |
| Cerrar viaje y «Listo para facturar» | Correcto: cerrado sin tarifa → con una tarifa de prueba de 100.00 USD aparece «Listos para facturar» (ITBMS 7.00, botón CSV). No se marcó facturado |
| **No verificado** | Si la foto quedó DISPONIBLE (liberada por reconstrucción): ninguna pantalla del propietario muestra el estado del archivo ni permite bajarlo; se confirmará con el cron de las 09:00 UTC o entrando como cliente del portal. Tampoco se probaron: invitación por correo (envía correo real, sin OK), móvil, portal del cliente, app sin conexión |

Datos de prueba que quedaron en staging (tenant Panatruck Demo): viaje `PANATRUCK-DEMO-TR-0011` (cerrado), su evidencia y POD, y una tarifa activa de 100.00 USD (Cliente Portuario Panama × Carga terrestre o especial).

**Hallazgos del recorrido**
1. Faltan tildes y eñes en muchos textos de la interfaz («Contrasena», «Operacion», «Vehiculo», «Configuracion», «Tecnologia», «Observacion», «Estimacion», «Asignacion», «Instalar aplicacion»).
2. Formato de fechas inconsistente: la lista de viajes muestra `11/13/2026, 4:18 a. m.` (mes primero), mientras el formulario de viaje usa día primero y los hitos usan «13 nov».
3. En 3 de unas 6 acciones hechas con clics automáticos, el botón («Asignar», «Avanzar») se quedó con el círculo de carga y deshabilitado aunque el dato se guardó y el aviso de éxito apareció; recargar lo resuelve. El servidor respondió en 0,7 s (cabecera) y 1 s (cuerpo, 245 KB). No concluyente: con clic por JavaScript pasó solo a veces; hay que repetirlo con un clic humano antes de tocar código.
4. El propietario no ve el estado del archivo (`fileStatusLabel` está definido y no se usa) ni puede descargar la evidencia o el POD: el único enlace de descarga está en el portal del cliente. El texto «Esperando escaneo» que documentan CURRENT_STATE y ADR-036 no aparece en ninguna pantalla.
5. Cada pantalla de viajes precarga unas 8 variantes (`?fase=…`, tablero, nuevo viaje) dos veces; es carga innecesaria de red.

--- | --- |
| `tsc --noEmit`, `eslint` (archivos tocados), `security:check`, `pnpm build` | Pasan; sharp queda incluido en el empaquetado de la ruta de subida (`.nft.json`) |
| `pnpm test` | 2058 pasan en 107 archivos (nuevo `image-cdr.test.ts` con sharp real: EXIF/GPS, políglota, texto PNG, CRC inválido, orientación, 4 096 px, > 40 MP, basura, interruptor) |
| `pnpm test:db` (BD y MinIO locales) | 144 pasan en 19 archivos (nuevo `file-cdr.db.test.ts`, 9: interruptor apagado/«1», imagen liberada reconstruida, PDF nunca, imagen rota, antivirus activo manda, cron con 26 PDF más viejos) |
| Mutaciones | Detectadas las 6: liberar cualquier tipo, publicar el original, sin «imágenes primero», insistir con PDF, interruptor laxo, no reconstruir en la subida (E2E) |
| E2E | `image-cdr.spec.ts` 2/2 (subida real por la API del conductor en Next con ClamAV local) y 29/29 con `service-workflow`, `file-security`, `pwa-photo-sync` |
| No verificado | sharp en el runtime de Vercel (lo muestra el chequeo `image_cdr` tras desplegar); liberación sin antivirus en la nube; fotos reales de teléfonos |

---

## 2026-12-05 — Índice de viajes por fecha programada (ADR-051) — fusionada (PR #10, `45de7a2`)

| Verificación | Resultado |
| --- | --- |
| Migración `20261205112301_trip_scheduled_at_index` | Solo un `CREATE INDEX`; aplicada en la base local y **en staging** (2026-12-05, tras respaldo cifrado con suma de control verificada; `db:deploy --status` al día; RLS 76/76 y 0 privilegios `anon`/`authenticated`, solo lectura) |
| `pnpm test:db` (BD local) | 128 pasan en 17 archivos (nuevo `trip-index.db.test.ts`) |
| Efecto en rendimiento | **No medido** (la base local tiene pocos viajes) |
| CI de GitHub | 5/5 verde en el PR #10; Production READY, `/login` y liveness 200 |
| No verificado | Efecto del índice con datos grandes; restauración de prueba del respaldo de hoy |

---

## 2026-12-05 — Rentabilidad: páginas y aviso de cifras parciales (ADR-050) — fusionada (PR #9, `f656010`)

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint`, `security:check`, `pnpm build` | Pasan |
| `pnpm test` | 2023 pasan en 105 archivos |
| `pnpm test:db` (BD local) | 127 pasan en 16 archivos (nuevo `finance-lines-cap.db.test.ts`, 7). Mutación comprobada: `>`→`>=` en el borde del tope rompe 2 pruebas |
| E2E `finance-period`, `asset-profitability` | 2 de 2 pasan con `--retries=0` |
| Rendimiento (medido, prueba temporal no incluida) | 30 000 líneas: ~2,6 s y ~90 MB (BD local) |
| Revisión independiente | Sin hallazgos altos; 2 medios y varios bajos corregidos (ver ADR-050) |
| Sin migración | El índice `(tenantId, scheduledAt)` en `Trip` sigue pendiente de aprobación |
| No verificado | El aviso y el 422 en E2E/navegador (exige >20 000 líneas); PDF con volúmenes grandes; Vercel con 50 000 líneas; datos reales |

---

## 2026-12-05 — Órdenes antiguas con código libre (ADR-049) — fusionada (PR #8, `8b4fd3c`)

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint`, `security:check`, `pnpm build` | Pasan |
| `pnpm test` | 2023 pasan en 105 archivos (+3 en `asset-code.test.ts`) |
| `pnpm test:db` (BD local) | 120 pasan en 15 archivos (nuevo `maintenance-legacy-codes.db.test.ts`, 11). Mutación comprobada: comparar el código sin normalizar rompe 3 pruebas |
| E2E `maintenance-orphan-orders.spec.ts` (nuevo), `maintenance-asset-code`, `service-due`, `asset-profitability`, `panama-modules` (mantenimiento) | 6 pasan con `--retries=0`; `panama-modules` «owner ve equipos bloqueados» falló una vez con la intermitencia conocida (copia oculta del streaming de Next: `getByText` encuentra 2 elementos) y pasa al repetir |
| Revisión independiente | Sin hallazgos altos; 3 medios y varios bajos corregidos o documentados (ver ADR-049). El revisor no ejecutó pruebas |
| Sin migración | No hay cambios de esquema; ninguna orden se reescribe sola |
| No verificado | Con datos reales de una flota; en la nube (no desplegado) |

---

## 2026-12-04 — Código de activo validado contra la flota (ADR-048) — fusionada (PR #7, `12bdb8e`)

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint` | Pasan |
| `pnpm test` | 2020 pasan en 105 archivos (nuevo `asset-code.test.ts`, 10) |
| `pnpm test:db` (BD local) | 109 pasan en 14 archivos (nuevo `maintenance-asset-code.db.test.ts`, 5: mayúsculas, placa, vehículo/equipo separados, inexistente, nunca cruza tenants) |
| `pnpm build`, `security:check` | Pasan |
| E2E `maintenance-asset-code.spec.ts` (nuevo) | MAINT-ASSET-001: 1 de 1 pasa con `--retries=0` (incluye que sin el marcador de la casilla la orden bloquea; código inexistente rechazado conservando lo escrito y sin crear orden; mayúsculas/espacios y placa guardan el código canónico; vehículo no sirve como equipo; casilla desmarcada guarda `blocksAsset=false`; auditoría con `typedAs`) |
| E2E `service-due.spec.ts` (actualizado: ahora crea el vehículo en la flota) | 1 de 1 pasa |
| Defecto hallado y corregido de paso | La casilla «Bloquea el equipo» desmarcada se ignoraba (siempre quedaba en «sí») |
| Revisión independiente | Sin hallazgos altos; 2 medios (casilla sin marcador → corregido; órdenes antiguas sin bloquear → documentado) |
| Sin migración | No hay cambios de esquema; las órdenes existentes no se tocan |
| No verificado | Con datos reales de una flota; en la nube (no desplegado) |

---

## 2026-12-04 — Rentabilidad por periodo (ADR-047) — rama `feat/fase4-rentabilidad-periodo`

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint . --max-warnings=0`, `security:check`, `pnpm build` | Pasan (tsc/eslint repetidos tras las correcciones de la revisión) |
| `pnpm test` | 2010 pasan en 104 archivos (nuevo `period.test.ts`, 14) |
| `pnpm test:db` (BD local) | 104 pasan en 13 archivos (nuevo `finance-period.db.test.ts`, 4: bordes del día de Panamá, último día inclusivo, mantenimiento por `completedAt`, aislamiento entre tenants). Mutación comprobada: `lt`→`lte` rompe 2 pruebas |
| E2E `finance-period.spec.ts` (nuevo) | FIN-PERIOD-001: 1 de 1 pasa con `--retries=0` tras las correcciones (presets, enlaces con periodo, rango por formulario, aviso por valores inválidos, URL con basura sin error, CSV y PDF respetan el periodo y devuelven 400 con uno inválido, 375 px sin desborde, despachador sin acceso a pantalla/PDF/CSV). Con `asset-profitability`: 2 de 2 |
| E2E de regresión (`finance-period`, `asset-profitability`, `panama-modules`, `service-due`, `phase2-navigation`, `onboarding-journey`, `runtime-auth-isolation`; corrida previa a las correcciones de la revisión) | 19 pasan + 3 intermitentes conocidas que pasan al reintentar (cumplimiento, hazmat, conductor; copias ocultas del streaming de Next), 0 fallos finales |
| Revisión independiente | Sin hallazgos altos; 1 medio (descargas con periodo inválido sin aviso → ahora 400) y bajos corregidos (ver ADR-047). El revisor no ejecutó los E2E |
| Verificación visual | Capturas de escritorio y móvil (375 px) del selector y del formulario de rango revisadas |
| Sin migración | No hay cambios de esquema |
| No verificado | Con datos reales de una flota; en la nube (no desplegado); rendimiento con muchos miles de líneas |

---

## 2026-12-04 — Rentabilidad por activo (ADR-046) — rama `feat/fase4-rentabilidad-equipo-conductor`

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint . --max-warnings=0`, `security:check`, `pnpm build` | Pasan |
| `pnpm test` | 1996 pasan en 103 archivos (nuevo `asset-profitability.test.ts`, 11) |
| `pnpm test:db` (BD local) | 100 pasan en 12 archivos (nuevo `asset-profitability.db.test.ts`, 5: homónimos, mantenimiento por tipo/tenant/código, costo puro y código inexistente, 250 órdenes sin truncar, aislamiento entre tenants). Mutación comprobada: agrupar el conductor por nombre rompe la prueba |
| E2E `asset-profitability.spec.ts` (nuevo) | FIN-ASSET-001: 1 de 1 pasa con `--retries=0` (margen neto de vehículo y remolque, fila sin activo marcada con negativo `-$80.00`, 375 px sin desborde, PDF válido, despachador sin acceso a la página ni al PDF) |
| E2E de regresión (`panama-modules`, `phase2-navigation`, `onboarding-journey`, `runtime-auth-isolation`, `service-due`, `asset-profitability`) | 17 pasan + 4 intermitentes conocidas que pasan al reintentar (copias ocultas del streaming de Next: cumplimiento, hazmat, mantenimiento, conductor), 0 fallos finales; las de Finanzas pasan |
| Revisión independiente | Sin hallazgos altos; 2 medios y varios bajos corregidos con pruebas (ver ADR-046) |
| Defectos hallados y corregidos de paso | `/finance` ensanchaba el viewport a 676 px en móvil (falta de `min-w-0`); la tabla de seis columnas recortaba «Margen neto» en dos columnas (ahora ancho completo) |
| Sin migración | No hay cambios de esquema |
| No verificado | Con datos reales de una flota; en la nube (no desplegado); el contenido de las tablas nuevas dentro del PDF (solo se comprueba que se genera un PDF válido) |

---

## 2026-12-04 — «Servicios por vencer» (ADR-045) — rama `feat/fase4-servicios-por-vencer`

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint . --max-warnings=0`, `security:check` | Pasan |
| `pnpm test` | 1986 pasan en 102 archivos (nuevas: `service-due` 13, regla de la bandeja +2) |
| `pnpm test:db` (BD local) | 95 pasan en 11 archivos (nuevo `service-due.db.test.ts`, 4: reglas con datos reales, aislamiento entre tenants con el mismo código, preventiva completada que cierra el aviso, tenant vacío) |
| E2E `service-due.spec.ts` (nuevo) | MNT-DUE-001: 1 de 1 pasa con `--retries=0` (tarjeta y aviso en el Resumen, km informativo, equipo lejano ausente, 375 px sin desborde, despachador sin aviso, programar la orden lo hace desaparecer, e iniciarla y completarla no lo hace reaparecer) |
| E2E de regresión (`panama-modules`, `phase2-navigation`, `onboarding-journey`, `runtime-auth-isolation`, `service-due`) | Segunda corrida tras las correcciones de la revisión: 19 pasan + 1 intermitente conocida (cumplimiento, copias ocultas del streaming de Next) que pasa al reintentar, 0 fallos. `pnpm build` pasa |
| Revisión independiente | Defecto alto (el aviso reaparecía al completar la orden que lo cubría) y 4 menores, corregidos con pruebas de regresión (ver ADR-045) |
| Defecto hallado y corregido | `/maintenance` ensanchaba el viewport a 760 px en móvil (tabla de órdenes dentro de la rejilla sin `min-w-0`); corregido y cubierto por el E2E |
| Sin migración | No hay cambios de esquema |
| No verificado | Con datos reales de una flota; en la nube (no desplegado); aviso por km (no existe odómetro en vivo, ver ADR-045) |

## 2026-12-04 — Enlace de seguimiento y posición del conductor (ADR-043, ADR-044) — rama `feat/fase3-seguimiento-posicion`

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint .` | Pasan (exit 0) |
| `pnpm test` | 1971 pasan en 101 archivos (nuevas: `tracking`, `driver-position`, plantillas, protocolo, permisos, módulos; +2 tras la revisión independiente) |
| `pnpm test:db` (BD local) | 91 pasan en 10 archivos (nuevo `tracking-position.db.test.ts`, 18: aislamiento, hash único, vencido/revocado, módulo apagado, notificación única, posición ligada al evento, `CHECK`, purga, cascada) |
| `pnpm security:check` | Pasa (incluye tipos) |
| `pnpm build` | Pasa (ruta `/seguimiento/[token]` incluida), repetido tras los arreglos de la revisión |
| Revisión de seguridad independiente (agente de solo lectura) | Sin hallazgos altos ni medios. Corregidos con prueba de regresión: carrera de retirada de consentimiento (comprobación `FOR SHARE` dentro de la transacción; la prueba **falla sin el arreglo**, verificado por mutación) y `capturedAt` acotado a 24 h contra el reloj del servidor. Residuales bajos documentados en ADR-043/044. Tras los arreglos: tsc, eslint, `security:check`, E2E `tracking-position` + `offline-sync` + `pwa-photo-sync` + `driver-setup` = 25 de 25 con `--retries=0` |
| Higiene del diff | `prisma/schema.prisma` había quedado reformateado por `prisma format` (1318 líneas); se restauró el formato original y quedan 88 líneas reales; `prisma migrate diff` confirma que el esquema es idéntico (sin diferencias) |
| E2E `tracking-position.spec.ts` (nuevo) | TRK-001 y TRK-002: 2 de 2 pasan con `--retries=0` (correo real en Mailpit, geolocalización simulada por Playwright) |
| **E2E Playwright completa** | **117 pasan + 4 intermitentes (pasan al reintentar: `invitations` INV-001, `panama-modules` cumplimiento y hazmat, `runtime-auth-isolation` conductor) + 1 fallo (`security-auth` SEC-AUTH-002, «Solicitud recibida» no apareció dos veces) con SEC-AUTH-003/004 sin ejecutar por depender de él (11,5 min)**. Al repetir `security-auth.spec.ts` solo, **4 de 4 pasan** (`--retries=0`): el fallo es de estado acumulado en la corrida larga (límite de uso del formulario de recuperación), no de este cambio (esos archivos no se tocaron). No reproducido el límite de uso como causa exacta |
| Defectos hallados y corregidos al probar | Revocar: el aviso se desmonta con la fila (se comprueba el estado en BD); campo `type="email"` nativo impedía ver el error del servidor (el test usa un correo válido para el navegador pero inválido para el servidor); localizador de TRK-002 apuntaba a otra tarjeta de viaje (ahora por el contador «(1)») |
| Entorno | El puerto 3000 es fijo en config y specs y otro proyecto del usuario (renders de Remotion) lo ocupaba: la primera ejecución fue contra un servidor ajeno (404 en `/login`); se esperó a que quedara libre y se usó el `pnpm dev` propio |
| Staging (2026-12-04, OK del dueño) | Respaldo cifrado `2026-12-04_15-11-21` verificado y restaurado en Postgres local (72 tablas; users 8, tenants 2, trips 15); `db:deploy` aplicó `20261204131432` (`--status`: up to date); RLS 76/76 tablas, las 4 nuevas con RLS, 0 privilegios `anon`/`authenticated` |
| CI del PR #3 (GitHub) | Lint/Typecheck/Test/Build, Dependency audit y **Playwright E2E** pasan; Vercel Preview READY |
| Production tras fusionar (`9b96382`, 2026-12-04) | `dpl_FTAX6cXx…` READY; liveness 200; `/seguimiento/<token inventado>` 200 con «Enlace no válido o vencido» y cabeceras `no-referrer`, `noindex`, `no-store`; sin errores/avisos en los logs de runtime |
| No verificado | Pantallas nuevas con sesión en la nube; geolocalización en teléfono real; envío con el proveedor de correo real; texto de consentimiento (borrador sin revisión legal)|

## 2026-12-03 — Tarifario y «Listo para facturar» (ADR-042)

| Verificación | Resultado |
| --- | --- |
| `tsc`, `eslint src tests`, `security:check`, `pnpm build` | Pasan (la ruta `/t/[tenantSlug]/finance/billing` compila) |
| `pnpm test` | 1922 pasan en 99 archivos (nuevas: `billing` 8, menú +1) |
| `pnpm test:db` (BD local) | 73 pasan en 9 archivos (nuevo `billing.db.test.ts`, 7: unicidad, CHECK de monto y moneda, aislamiento entre tenants, listos/sin tarifa/facturados, marca única, cascada) |
| E2E `billing.spec.ts` (nuevo) | BILL-001 (monto mal escrito rechazado, tarifa 1250.50, ITBMS 87.54, CSV, marca con n.º de factura y auditoría) y BILL-002 (despachador sin menú, página ni CSV): 2 de 2 pasan |
| **E2E Playwright completa** | **120 pasan + 1 intermitente conocido (`panama-modules` mantenimiento, copias ocultas del streaming) + 1 omitida condicional preexistente (no identificada), 0 fallos (19,3 min)**; `e2e:cleanup` aplicado |
| Navegador / móvil | Capturas con datos en un tenant descartable (1440 px y 375 px): sin desborde horizontal (375 = 375) |
| Defecto hallado y corregido | El aviso de éxito de «Marcar facturado» se perdía al desaparecer la fila; ahora redirige con `?aviso=` |
| Staging (2026-12-04, OK del dueño) | Respaldo cifrado `2026-12-04_01-51-54` verificado y restaurado en Postgres local (70 tablas; users 8, tenants 2, trips 15); `db:deploy` aplicó `20261204011333` (`--status`: up to date); RLS 72/72 tablas, `rate_cards`/`trip_billing_marks` con RLS, 0 privilegios `anon`/`authenticated` |
| Preview (commit 8698030, READY) | liveness 200; `/invitacion/<token inventado>` lee de la BD («Enlace no válido»); sin errores en logs de runtime; `health` 503 UNHEALTHY (causa no confirmada; esperado por ClamAV/Fly) |
| No verificado | `/finance/billing` con sesión en la nube, uso real del CSV por un contador, causa exacta del 503 de health |

## 2026-12-03 — Tablero de despacho en columnas (ADR-039, punto 15)

| Verificación | Resultado |
| --- | --- |
| `tsc`, `eslint src tests` | Pasan |
| `pnpm test` | 1913 pasan en 98 archivos (2 nuevas: `groupByDispatchPhase`, `parseTripsView`) |
| E2E `phase2-navigation` (MOD-001, PHASE-001, PHASE-002 nueva) | 3 de 3 pasan. Un login transitorio de MOD-001 falló una vez y pasó al repetir; PHASE-002 usa `:visible` por la copia oculta del streaming de Next en desarrollo |
| Navegador local (operaciones) | Tablero con seis columnas y conteos; el clic en una tarjeta lleva a `?fase=…#trip-…` con las tarjetas operativas |
| No verificado | La E2E completa tras este cambio; el CI de GitHub |

## 2026-12-03 — Almacén S3 de pruebas (ADR-041)

| Verificación | Resultado |
| --- | --- |
| `docker manifest inspect` | `minio/minio:latest` y `quay.io/minio/minio` (incluida la etiqueta fijada) fallan; `adobe/s3mock:5`, SeaweedFS y VersityGW existen |
| Sonda S3 contra S3Mock | CreateBucket, HeadBucket, Put, Head, Copy, Get, URL prefirmada y Delete correctos |
| E2E con subidas sobre S3Mock (local) | `service-workflow`, `csv-import`, `panama-modules`, `file-security`, `pwa-photo-sync`, `offline-sync`: 47 pasan, 0 fallos (1 intermitente conocido de `panama-modules`) |
| Hallazgo | Con volumen nombrado y sin `user: root` S3Mock devuelve 500 (uid 1000 sin permiso de escritura); corregido |
| No verificado | El workflow E2E en GitHub y ClamAV en el runner |

## 2026-12-03 — Fase 2, corte 2 (ADR-039: bloqueo de acciones, fases, bandeja de atención, perfiles)

| Verificación | Resultado |
| --- | --- |
| `tsc --noEmit`, `eslint src tests` | Pasan |
| `pnpm test` | 1911 pasan en 98 archivos (nuevas: `dispatch-phase` 6, `attention` 8) |
| `pnpm test:db` (BD local) | 66 pasan en 8 archivos |
| `pnpm security:check`, `pnpm build` | Pasan |
| **E2E Playwright completa** (con la bandeja y las pestañas ya en el Resumen) | **115 pasan + 4 intermitentes que pasaron al reintentar (`panama-modules` ×2 por copias ocultas del streaming, preexistente; `FEEDBACK-E2E-001`; `E2E-FLOW-001`), 0 fallos (9,8 min)**. Incluye `phase2-navigation.spec.ts` (MOD-001 interruptor de módulo por el propietario, PHASE-001 filtro por fase). `e2e:cleanup` aplicado |
| Navegador local, 375 px, Resumen | `scrollWidth` 375 = viewport, sin elementos fuera de pantalla (antes 476→455 por texto largo y filas de actividad) |
| Fase en la tarjeta del viaje (commit posterior) | tsc y eslint limpios; E2E `service-workflow`, `trip-exceptions` y `phase2-navigation`: 12 de 12 pasan (3,2 min). La suite completa no se repitió tras este cambio menor |
| Preview de Vercel (rama publicada en `origin`, `dpl_Dq69YJK…`) | Build en READY; `/api/internal/health` 503 por `clamav` (misma causa que Production: Fly.io sin tarjeta). Sin sesión ni flujos probados en la nube |
| No verificado | Producción/staging (nada desplegado); alternar módulos en la nube; la bandeja con datos reales de un cliente |

## 2026-12-03 — Fase 2, corte 1 (ADR-039)

| Verificación | Resultado |
| --- | --- |
| `pnpm typecheck`, `pnpm lint` | Pasan |
| `pnpm test` | 1897 pasan en 96 archivos |
| `pnpm test:db` (BD local) | 66 pasan en 8 archivos (4 nuevas: `modules.db.test.ts`) |
| `pnpm security:check`, `pnpm build` | Pasan |
| Navegador local (demo, operaciones) | Menú de seis secciones; con `hazmat`/`finance` apagados desaparecen del menú, `/hazmat` y `/export/hazmat` dan 404, `/export/containers` 200. Filas temporales borradas |
| E2E Playwright (selectivas, tras instalar Chromium con OK del dueño) | **20 de 20 pasan en 2,7 min** (`panama-modules`, `runtime-auth-isolation`, `catalog-access`, `onboarding-journey`). La suite E2E completa NO se corrió. Aviso preexistente en consola de `useOfflineQueue` (getServerSnapshot sin caché), ajeno a este corte |
| Production health | 503 UNHEALTHY por `clamav` (Fly.io: «trial has ended») |

Fecha: 2026-11-16 (Fase 1 de simplificación — ADR-038)

| Verificación | Resultado |
| --- | --- |
| `pnpm exec tsc --noEmit`, `eslint .` | Pasan |
| `pnpm test` (Vitest, suite normal) | 1887 tests pasan en 95 archivos, con `TZ=UTC` y con `TZ=America/Panama`; línea base previa: 596. Las pruebas del motor de conductores y de `datetime` también con Tokio, Kiritimati (UTC+14) y Los Ángeles |
| **E2E completa de regresión** | **114 pasan + 3 flaky (`panama-modules` ×3: copias ocultas del streaming de Next, preexistente), 0 fallos (10,6 min)**; incluye CSV, portal, conductor, onboarding, invitaciones (3) y acceso/aislamiento/límites (4). Limpieza `e2e:cleanup` aplicada |
| E2E `catalog-access.spec.ts` (nuevo) | ACCESS-001…004 pasan; 4 mutaciones (ficha de cliente sin filtro de tenant, despachador con permiso de gestión, reactivar sin límite de plan, operaciones con acceso al portal) detectadas; código restaurado |
| **`pnpm test:db` (BD real, local)** | **62 pruebas pasan en 7 archivos (referencias, concurrencia, límites de plan, importación CSV, consultas, esquema, invitaciones, día local)**; repetible, sin residuos (0 tenants `zz-*`, 0 usuarios `@zz-db.local`/`@e2e.local`, 0 invitaciones de prueba) |
| E2E `invitations.spec.ts` (nuevo) | 3 de 3 pasan (INV-001 cuenta nueva y enlace no reutilizable, INV-002 cuenta existente con su sesión vía `/login?next=`, INV-003 enlace inventado) |
| Mutaciones sobre la aceptación de invitaciones | 7 de 7 detectadas por `test:db`; archivos restaurados |
| `pnpm security:check` | Pasa, y ahora de verdad: `grepMissing` corría con un error de shell y varias comprobaciones pasaban en vacío. Con un `fetch(` plantado en `disabled/gps.ts` falla (revertido) |
| `pnpm build` (con `/invitacion/[token]`) | Pasa |
| Mutaciones sobre código de producción | 7 de 7 detectadas por `test:db` (sin bloqueo del plan, `FOR UPDATE`, referencia sin +1, bloqueo sin efecto, importación sin límite, importación sin `tenantId`, conteo con inactivos); archivos restaurados (`git diff` solo `package.json`) |
| E2E `csv-import.spec.ts` tras el arreglo de `import-apply.ts` | 2 de 2 pasan (`.env.local` exportado: `global-setup` no lo carga solo). La E2E completa NO se repitió tras este cambio |
| `pnpm security:check` | Pasa |
| `pnpm build` | Pasa (rutas nuevas: customers, fleet, locations, services, trips/new) |
| `prisma migrate deploy` + `migrate diff` (BD local) | Migración aplicada, sin deriva |
| **E2E completa (local, ClamAV activo)** | **106 pasan + 4 flaky (pasan al reintentar), 0 fallos (8,5 min)**, con las specs nuevas ONB-001, CSV-001/002, PORTAL-001/002/003 y DRV-001. Flaky: ONB-001 (selector ya acotado a `<main>`), `panama-modules` ×2 y FEEDBACK-E2E-001: copias ocultas del streaming (preexistente) |
| ONB-001 (nuevo) | Tenant descartable → cliente, vehículo, equipo, lugar → Nuevo viaje → asignación sin equipo → servicio con equipo → desaparece "Primeros pasos"; `scheduledAt` = 19:00 UTC para 14:00 de Panamá verificado en la BD |
| Revisión visual (Playwright, 1440 y 375 px) | Páginas nuevas sin desborde horizontal tras corregir `min-w-0` y el contenedor de tablas |
| Revisión adversarial del diseño | 5 lentes, 56 verificaciones independientes, 67 hallazgos no refutados (ver ADR-038) |

### Despliegue a staging (2026-11-16, autorizado por el dueño)

| Verificación | Resultado |
| --- | --- |
| Uso frente a plan (SQL de solo lectura en Supabase) | `panatruck-demo` (PROFESSIONAL): 3/30 clientes, 5/50 vehículos; `translogistica-demo` (STARTER): 2/6 y 5/10. Ningún tenant por encima de su tope |
| Backup cifrado (`pnpm backup:postgres`) + `pnpm backup:verify` | 239,7 KB, checksum verificado |
| Restauración real del backup (`pnpm backup:restore:postgres`, base local descartable) | 70 tablas; `tenants` 2, `users` 8, `trips` 15, `audit_logs` 6; la base de prueba se eliminó |
| `pnpm db:deploy --status` → `pnpm db:deploy` → `--status` | Solo `20261115181215_…` pendiente; aplicada; «Database schema is up to date!» |
| Columnas nuevas en Supabase (solo lectura) | `locations.active` NOT NULL default true; `latitude` y `trip_assignments.equipment_id` anulables; `service_requests.source` default `'PORTAL'` (15 filas existentes = PORTAL); `service_types.requires_equipment` default true (6 filas = true) |
| Endurecimiento (en lugar de re-ejecutar `harden.sql`, que requiere el rol `postgres`) | RLS en 70/70 tablas; 0 privilegios de `anon`/`authenticated` sobre tablas; 0 funciones ejecutables por ellos. El `USAGE` del esquema `public` viene del grant por defecto a `PUBLIC`, no de esos roles |
| Escaneo del parche publicado (8 commits) | 0 coincidencias exactas con los 11 valores de `.env.staging.local`; los únicos patrones genéricos son URLs de prueba locales (`user:secret@localhost`) |
| Preview de Vercel `dpl_Ep5Gav41…` (commit `9204482`) | Build `READY`; `/api/internal/health` 200 `HEALTHY`; `/invitacion/<token inventado>` 200 con «Enlace no válido» (la ruta nueva consulta la base migrada); sin entradas en los logs de ejecución |
| Health de Production (código anterior, base ya migrada) | 503 a las 19:59 UTC solo por `clamav` (el gateway de Fly dio 503 en `/livez` tres veces seguidas y luego 200); 200 `HEALTHY` a las 20:00. Postgres, Prisma y storage no fallaron. Causa de la caída de ClamAV no investigada |

### Fusión a `main` (2026-11-16, PR #1)

| Verificación | Resultado |
| --- | --- |
| CI de GitHub en el HEAD `61b87f0` | **Pasan:** Lint / Typecheck / Test / Build (1 m 54 s; migraciones desde cero en Linux limpio, lint, typecheck, tests, `security:check`, build), Dependency audit (tras definir `DATABASE_URL` en el job) y los dos checks de Vercel. **Falla:** Playwright E2E (29 s) en «Initialize containers»: `pull access denied for minio/minio`; no ejecutó ninguna prueba. Misma causa y mismo resultado que las 12 ejecuciones previas de `main` (desde 2026-11-13) |
| Fusión | Merge commit `f8d5b3d` en `main`, con la E2E de GitHub en rojo por esa causa previa y con aprobación del dueño |
| Deployment de Production `dpl_3SwnnsudJwSe4HpfFRnqjn3dwHj8` (commit `f8d5b3d`) | Build `success`. `/api/internal/health`: 503 a las 21:03:03 UTC solo por `clamav` (la primera respuesta de `/livez` del gateway de Fly tardó 24 s; después 200 en 0,4 s) y 200 `HEALTHY` a las 21:03:40. `/invitacion/<token inventado>` 200 con «Enlace no válido»; `/login` sin credenciales demo; `robots.txt` 200. Sin errores en los logs de ejecución (solo el aviso `health.degraded`) |

## No ejecutado
- Flujos con sesión en staging (Primeros pasos, importación CSV, Nuevo viaje, invitación con correo real de Resend): no se tecleó ninguna credencial; hay que recorrerlos a mano.
- `harden.sql` no se re-ejecutó (se verificó su resultado en solo lectura, ver arriba).
- Ninguna E2E de Playwright corrió en GitHub (ver arriba): la única E2E completa sigue siendo la local.
- La E2E completa no se repitió tras la corrección de hora (BIZ-08); `test:db` contra staging sigue bloqueado a propósito.

---

Fecha: 2026-11-13 (Auditoría de producción y endurecimiento — ADR-037)

## Auditoría y correcciones

| Verificación | Resultado |
| --- | --- |
| Auditoría de solo lectura (6 lentes, 98 agentes) | 46 hallazgos: 40 confirmados por 2 verificadores, 2 en disputa, 4 descartados. Ninguno crítico |
| Correcciones (5 grupos de archivos disjuntos) + 2 revisores por grupo | 28 observaciones de revisión; corregidas todas las bloqueantes y mayores y la mayoría de las menores |
| `pnpm typecheck`, `pnpm lint` | Pasan |
| `pnpm test` | 59 archivos, 596 tests pasan |
| `pnpm security:check` | Pasa |
| `pnpm build` | Pasa |
| **E2E completa (local, ClamAV activo)** | **102 pasan + 1 intermitente (pasa al reintentar), 0 fallos, 0 omitidos (8,3 min)**. Intermitente: Panamá — cumplimiento (carga de `/t/…/compliance`) |
| Respaldo cifrado de Supabase staging (`pnpm backup:postgres` con `BACKUP_DATABASE_URL`) | 235,2 KB; checksum verificado (`backup:verify`) |
| **Simulacro de restauración** (`backup:restore:postgres` en un Postgres local descartable) | **70 tablas restauradas**; users 8, tenants 2, trips 15, service_requests 15, audit_logs 2; base descartable eliminada |

## Despliegue con credenciales (2026-11-13, tras reconectar los conectores)

| Verificación | Resultado |
| --- | --- |
| SMTP Resend (`nodemailer.verify`, sin enviar correo) | Credenciales y TLS OK en `smtp.resend.com:465` |
| Cron `/api/internal/cron/maintenance` | Sin token 401; token incorrecto 401; token correcto 200: rescan 0, prune 0, health evaluado y alerta registrada |
| `robots.txt` y `sitemap.xml` con `APP_ENV=production` | `Allow: /` y `/login`, áreas privadas bloqueadas; sitemap con las dos URLs; sin `noindex` |
| Health público | Tras cargar la clave S3: **200 HEALTHY** (Postgres, Prisma, storage y gateway de ClamAV) |

## No ejecutado

- Pruebas contra el sitio desplegado con sesión (no se introducen credenciales en una URL no local).
- Envío real de correo desde la app y subida real de evidencia en el sitio desplegado: necesitan una sesión, y no se escriben credenciales en una URL que no es un entorno de pruebas.

---

Fecha: 2026-11-13 (Staging en la nube — ADR-036 — y rediseño "Manifiesto del istmo")

## Staging en la nube y rediseño

| Verificación | Resultado |
| --- | --- |
| `pnpm typecheck`, `pnpm lint` | Pasan |
| `pnpm test` (Vitest) | 35 archivos, 325 tests pasan (nuevos: `antivirus-http.test.ts`, `manifest.test.ts`) |
| Gateway ClamAV (`infra/clamav-gateway`) en Docker local | 401 sin token; `CLEAN` con archivo limpio; `INFECTED` con EICAR; 413 con 7 MB; primer arranque de unos 5 min |
| Supabase `nci-lct-staging` | 22 migraciones aplicadas con el rol `nci_app`; `harden.sql` ejecutado: RLS en 70/70 tablas, 0 permisos para `anon`/`authenticated` |
| Ataque por la Data API con la clave publicable | `GET /rest/v1/users`, `sessions`, `tenants` y `POST tenants` → 401 `permission denied` |
| Advisors de seguridad de Supabase | Solo `rls_enabled_no_policy` (INFO), que es el diseño: se niega todo a la Data API |
| Seed de staging (`APP_ENV=staging`) | 2 tenants, 8 usuarios, 15 viajes, 3 MFA; contraseña y TOTP propios (no los del repo) |
| Revisión visual en navegador (landing, login, portal) | Escritorio 1440×900 y móvil 375 px sin desborde horizontal. Corregidos: sellos del SVG en el origen (la animación CSS pisaba el `transform`), solape de etiquetas y la regla global `a {color: inherit}` sin capa que anulaba `text-*` en enlaces |
| **E2E completa** | **101 pasan + 2 flaky (pasan al reintentar), 0 fallos, 0 omitidos** (17,4 min). Flaky: TENANT-ADMIN-E2E-001 (copia oculta durante el streaming, selector estricto) y EXC-004 (timeout de carga) |

## Hallazgos

- `prisma.config.ts` y 7 scripts cargaban `.env.local` con `override: true`: un
  `DATABASE_URL` exportado apuntaba en silencio a la DB local. Corregido (las variables
  exportadas tienen precedencia); `e2e:cleanup` se niega a correr fuera de la DB local.
- Preexistente, no corregido: error de hidratación de `OfflineQueueBadge` en las páginas
  con shell (estado de la cola offline solo en el cliente).
- Las corridas E2E paralelas (dos suites a la vez) o con navegadores colgados producen
  fallos falsos: correr una sola suite por vez.

## No ejecutado

- Despliegue en Vercel y gateway en Fly.io: pendientes del login de Fly y de las
  credenciales de terceros (S3 de Supabase, Resend) que carga el dueño.

---

## Sesión anterior: seed renovable y limpieza de datos E2E (2026-11-12)

## Seed y limpieza de datos locales

| Comando / Verificación | Resultado |
| --- | --- |
| `pnpm e2e:cleanup` (dry-run) | Panatruck: 295 viajes E2E (217 `OFFLINE-E2E-*`, 78 convertidos desde el portal), 78 solicitudes, 101 documentos, 41 adjuntos, 55 incidentes, 664 recibos offline. Se conservan los 10 viajes del seed. TransLogistica: nada que limpiar |
| Respaldo previo | `pg_dump -Fc` de la DB local (1,3 MB) en el scratchpad de la sesión, fuera del repo |
| `pnpm e2e:cleanup --apply` | Aplicado en una transacción. 142 objetos de MinIO borrados. Un segundo dry-run reporta 0 pendientes |
| `pnpm db:seed` (re-ejecución) | Pasa. La póliza VH-1 vence ahora el 2027-01-31; VH-2 sigue vencida a propósito (2026-11-09) |
| `pnpm typecheck`, `pnpm lint` (archivos tocados), `pnpm test` | Pasan: 317 tests |
| ClamAV local | El contenedor `nci-lct-clamav` estaba detenido desde hace 3 meses. Se levantó con `docker compose up -d clamav` (healthy en 40 s) |
| E2E completa, 1.ª corrida (ClamAV detenido) | 86 pasan, 2 fallan, 1 flaky, 12 sin correr, 8,4 min. El dev server ya no se cae en `/trips`. Fallos: FILE-SEC-001 (ClamAV detenido) y E2E-FLOW-001, que recorre el flujo hasta el cierre y solo falla porque la evidencia queda en cuarentena sin antivirus |
| `file-security` + `service-workflow` + `offline-sync` con ClamAV | E2E-FLOW-001 pasa. `file-security` pasa 10/10 en dos corridas aisladas consecutivas |
| E2E completa, 2.ª corrida (ClamAV activo) | 87 pasan, 4 fallan, 4 flaky, 6 sin correr, 30 min. Todos los fallos (FILE-SEC-003/006, OFFLINE-E2E-001/007, E2E-FLOW-003, route-driver-recommendation, EXC-005) quedan en la pantalla de `/login`: es la carrera de hidratación de los helpers `login` (los snapshots de Playwright lo muestran). No es seed ni volumen de datos |

## Helper de login compartido y specs autosuficientes

| Comando / Verificación | Resultado |
| --- | --- |
| `tests/e2e/helpers/auth.ts` | Un único `login()` para las 11 specs: espera la hidratación real del formulario (props de React en el `<form>`), verifica los valores escritos, exige salir de `/login` y completa el TOTP del seed |
| Specs con dependencia de datos sobrantes | FILE-SEC-004 y FILE-SEC-008 crean su propio documento o adjunto (FILE-SEC-008 pasa un PNG real por el pipeline con ClamAV); PHOTO-SYNC/PHOTO-EXIF crean su viaje en `DELIVERY_IN_PROGRESS`. Todos limpian al terminar |
| Selectores con copia oculta durante el streaming | `getByRole("heading")` en el horario del conductor y `select[name='type']:visible` en feedback. Causa de la copia oculta no confirmada |
| `pnpm exec eslint tests/e2e`, `pnpm typecheck` | Pasan |
| **E2E completa (desde DB limpia, ClamAV activo)** | **103/103 pasan, 0 fallos, 0 flaky, 0 reintentos, 0 omitidos (15,2 min)** |

---

## Sesión anterior del mismo día (ADR-035)

## Resultados ejecutados

| Comando / Verificación | Resultado |
| --- | --- |
| `pnpm typecheck` | Pasa |
| `pnpm lint` | Pasa: 0 errores, 0 warnings |
| `pnpm test` (Vitest) | Pasa: 33 archivos, 317 tests (14 nuevos de máquinas de estado) |
| `pnpm security:check` | Pasa: 77/77 |
| `pnpm build` | Pasa |
| `prisma migrate deploy` + `migrate diff` contra la DB local | Migración aplicada, diff vacío (sin drift) |
| E2E `trip-exceptions.spec.ts` (EXC-001…006) | 6/6 pasan. Se ejecutaron en tandas, sin reintentos; no en una sola corrida |
| E2E `offline-sync.spec.ts` | 9/9 pasan, sin reintentos (corrida aislada) |
| E2E `service-workflow.spec.ts` E2E-FLOW-001 | Ver "Hallazgos de entorno" |
| E2E `panama-modules.spec.ts` (sin el test de selects de mantenimiento) | Pasan en corrida aislada |
| E2E `route-driver-recommendation.spec.ts` | 1 fallo + 1 flaky. Ver "Hallazgos de entorno" |

## Hallazgos de entorno (no son regresiones de ADR-035)

1. **La póliza de VH-1 del seed venció por calendario.** El seed usa `day(80)` desde
   julio, así que vence el 2026-10-05. La guarda de cumplimiento, cuya lógica no cambió,
   bloquea VH-1 y E2E-FLOW-001 no puede asignar. Antes el bloqueo era silencioso; ahora la
   UI lo explica.
   - Verificación: con una excepción de cumplimiento temporal para `VEHICULO:VH-1`, creada
     y borrada en la misma sesión, el flujo llegó a `EVIDENCE_SUBMITTED`. Recorrió
     asignación, los 10 avances del conductor y el registro de evidencia.
   - La aprobación del POD y el cierre se completaron con un spec temporal (ya borrado):
     `EVIDENCE_APPROVED` → POD generado → `CLOSED`, `proofReady=true`.
   - El test original agotó su timeout de 240 s cargando `/trips`.
2. **La DB local acumula 246 viajes activos de corridas previas.** `/t/panatruck-demo/trips`
   en `next dev` tarda minutos y llega a tumbar el dev server. Desde ese punto, todas las
   suites posteriores fallan con `ERR_CONNECTION_REFUSED`.
   - A/B: el test "los selects de asignación deshabilitan el vehículo en mantenimiento"
     **también falla sobre el código base sin cambios** (`git stash`: timeout de 60 s en
     `page.goto('/trips')`).
3. **`route-driver-recommendation.spec.ts`:**
   - el snapshot del fallo queda en `/login` con los valores por defecto del formulario
     (carrera de hidratación del helper `login`);
   - `getByText('Horario Semanal')` encuentra 2 elementos en la página de horarios.

   Ninguna de esas páginas se tocó en esta sesión.
4. `tests/e2e/global-setup.ts` no carga `.env.local`: hay que exportar las variables antes
   de `playwright test`.

## No ejecutado

- Suite E2E completa en una sola corrida verde (bloqueada por el punto 2).
- Prueba de concurrencia directa del `updateMany` de transiciones. El envío obsoleto se
  probó vía UI (EXC-003) y la carrera real de asignación con EXC-005.

## Conteos

| Tipo | Cantidad |
| --- | --- |
| Unit tests (Vitest) | 317 |
| E2E specs | 13 (nuevo: `trip-exceptions.spec.ts`) |
| Security checks | 77 |
| Prisma migrations | 23 |
| ADRs | 35 |

## 2026-12-05 — E2E de la guarda con orden antigua y estabilización de `panama-modules` (PR #11 fusionado, `68f270e`, sin código de producción)

| Comprobación | Resultado |
|---|---|
| `maintenance-legacy-guard.spec.ts` (MAINT-LEGACY-001): orden antigua `"  v-<código> "` EN_PROGRESO → la opción sale deshabilitada, el servidor rechaza aunque se fuerce la opción, y tras completar la orden la asignación procede | PASS |
| Mutación: quitar la normalización en `findBlockingOrderCodes` (`maintenance-data.ts`) | La prueba FALLA (esperaba «Mantenimiento bloqueante abierto»); código restaurado |
| `panama-modules` endurecida: aserciones con `locator("visible=true").first()` por la copia oculta del streaming de Next | 28/28 PASS con `--repeat-each=2 --retries=0` (panama-modules, legacy-guard, orphan-orders, asset-code) |
| `tsc --noEmit`, eslint de los dos specs | Sin errores |
| CI de GitHub del PR #11 | 5/5 verde (incluye Playwright E2E completo, 10 min); Production `dpl_AaJbRhgC…` READY, `/login` y liveness 200 |

## 2026-12-05 — Aviso por kilometraje (ADR-053) — PR #12 fusionado (`ae14012`)

| Comprobación | Resultado |
|---|---|
| `pnpm test` | 2040 pasan en 106 archivos |
| `pnpm test:db` | 135 pasan en 18 archivos (`service-due-km.db.test.ts`: 7) |
| E2E `service-due-km.spec.ts` (SVC-KM-001/002/003) + service-due, maintenance-*, panama-modules, asset-profitability | 19/19 con `--retries=0` |
| Mutaciones | quitar el filtro de tenant de las lecturas rompe la prueba de aislamiento; permitir bajar el odómetro sin «corrección» rompe SVC-KM-001; quitar el guard de estado de la transición rompe SVC-KM-002 |
| tsc, eslint, `security:check` | Sin errores / pasan |
| Revisión independiente | 0 altos; 2 medios y 3 bajos corregidos (ver ADR-053) |
| Migración `20261205140000_vehicle_odometer` | Aplicada en la base local y **en staging** (2026-12-05) tras respaldo cifrado con suma de control verificada; `db:deploy --status` al día; RLS 75/75 y 0 privilegios `anon`/`authenticated` (solo lectura); columnas `odometer_km` (integer) y `odometer_at` (timestamp) nulas; sin restauración de prueba |
| CI de GitHub del PR #12 | 5/5 verde (Playwright E2E completo 13 min); Production `dpl_FcLm1gxG…` READY, `/login` y liveness 200 |
| No verificado | Production con sesión iniciada (aviso por km con datos reales); build de producción local; datos reales de una flota; restauración de prueba del respaldo; carrera del registro manual (sin prueba) |
