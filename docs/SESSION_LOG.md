# SESSION LOG

## 2026-12-27 — Fusión de las pantallas que faltaban (sesión principal)

- El dueño aprobó: respaldo, migración de Neon y fusión de #63 con las pruebas en verde. Production respondió 200.

## 2026-12-27 — Pantallas que faltaban (sesión principal y dos subagentes)

- Un subagente de viajes y portal y otro de administración y módulos, cada uno en su copia; la sesión principal juntó, revisó y corrigió.
- Correcciones de la revisión: editar un documento no puede soltar un bloqueo de despacho; la marca ya no pide colores que nada muestra; el límite de documentos dice «solo aviso»; al cambiar la ruta las estimaciones quedan `STALE`.
- Bases locales temporales `nci_testdb` y `nci_uidb`, borradas. La nube no se tocó.

## 2026-12-26 — Blindaje entre empresas (sesión principal)

- Disparadores de mismo tenant en las tablas que faltaban, índices por viaje y consulta del inicio acotada.
- Base local temporal `nci_testdb`. La nube no se tocó.

## 2026-12-26 — Restos de la auditoría (sesión principal)

- Un subagente comprobó en el código qué hallazgos seguían abiertos; se corrigieron los que no pedían decisión ni migración.
- Base local temporal `nci_testdb` creada y borrada. La nube no se tocó.

## 2026-12-26 — Detalles menores del ensayo (sesión principal)

- Textos, búsqueda, listas de asignación, cola sin señal, asunto de la incidencia y avisos simulados de WhatsApp. Sin tocar la nube.

## 2026-12-26 — Ensayo local de la demostración (subagente)

- Guion recorrido con cada rol en local; base `nci_ensayo_main` (5433), conservada con dos empresas de ensayo. Sin cambios de código y sin tocar la nube.
- Guía de la demostración ajustada.

## 2026-12-26 — Fusiones de cobros, permisos y planes (sesión principal)

- Con aprobación del dueño: respaldos de Neon, migraciones `20261225200000`, `20261225210000` y `20261226000000`, y fusión de #55, #56, #57 y #58.
- `billing:backfill` en la nube solo en modo lista: 0 marcas.

## 2026-12-26 — Funciones según el plan (ADR-084)

- Sesión derivada; rama `claude/planes-autz06` desde `claude/permisos-autz07-c23b28` (PR #57, fusionado durante la sesión y traído de `origin/main`), base local nueva `nci_planes`. Sin tocar la nube.
- Aplicación en servidor, menú, módulos y pantallas; migración solo de datos; pruebas unitarias, de base y de navegador.
- Las pruebas de base de seguimiento y ubicación creaban empresas Starter; pasan a Professional.
- El arreglo de `security:check` se tomó de la rama del #57 (`0a4995f`), no se duplicó.
- Hubo que abrir Docker Desktop; eso también reinició los contenedores de otro proyecto, que se dejaron como estaban.

## 2026-12-25 — Arreglos del ensayo para la demostración (ADR-082)

- Sesión derivada; rama `claude/arreglos-demo` desde `origin/main` `f658e03`. Sin tocar la nube.
- Los cinco arreglos aprobados por el dueño; guía de la demostración actualizada.
- Por la carga de la máquina no se corrió en local `build`, `lint`, tipos, unitarias ni navegador: se dejaron a la CI. `test:db` se corrió con la carga por debajo de 40, base propia `nci_arreglos`.
- El portal para el equipo quedó fuera: el dueño usará una cuenta de cliente.

## 2026-12-25 — Un solo cobro para facturación y rentabilidad (ADR-081)

- Sesión derivada; rama `claude/unir-cobros-fin13` desde `origin/main` `2db844c`, base local propia `nci_cobros`. Sin tocar la nube.
- La máquina estaba con carga de varios cientos. Por indicación de la sesión principal no se corrieron en local lint, tipos, unitarias, build ni pruebas de navegador: las corre GitHub CI.
- Revisión independiente de solo lectura: nada grave; cuatro puntos corregidos (viajes sin base en «por facturar», aviso de anulación, «Cobro» de un viaje cancelado y pasos para corregir marcas antiguas).
- La vista previa de Vercel falló en el primer commit por un error de tipos en `billing-data.ts`; corregido en `c7f881a`.
- `main` con el PR #54 unido en la rama sin rebase (solo chocaban los documentos).
- Con la carga por debajo de 40: migración aplicada en `nci_cobros` sin diferencias con el esquema y `test:db` 407 de 407. CI en verde en `af60fe7`, incluida la E2E completa.

---

## 2026-12-25 — Ensayo de la demostración en local

- Sesión derivada; rama `claude/ensayo-demo-local` desde `origin/main` `8809e41`, base local `nci_ensayo`, build de producción en el puerto 3100.
- Recorrido de la guía con propietario, operaciones, despachador, conductor, cliente del portal y plataforma, a 1440 y 390 px; empresa creada desde cero con correos en Mailpit y MFA.
- Corregidos los fallos claros (ver `CURRENT_STATE.md`) con pruebas unitarias y `tests/e2e/demo-rehearsal.spec.ts`; las cinco de navegador fallan sin las correcciones.
- Guía ajustada a las pantallas y adenda en ADR-080.

---

## 2026-12-25 — Tres pendientes técnicos

- Sesión derivada; rama `claude/cierre-pendientes-s1` desde `origin/main` `8809e41`, base local propia `nci_s1`. Sin tocar la nube.
- Los dos primeros fallos se reprodujeron antes de corregirlos (arranque sin `DATABASE_URL` y aviso en la consola del conductor).
- Con 50 000 documentos la primera versión de la página aún tardaba 1 s por la consulta de «Reemplazado»; se reescribió y se volvió a medir.
- Una prueba temporal mía borró filas de `nci_s1` al limpiar con un argumento equivocado; la base se recreó. Ninguna otra base se tocó.

---

## 2026-12-25 — Menú único, portal y `.env.example` (ADR-080)

- Sesión derivada; rama `claude/demo-navegacion-portal` desde `origin/main` `11f489e`, bases locales nuevas `nci_nav` y `nci_nav_e2e`. Sin tocar la nube.
- Verificado en el navegador a 1440 y 390 px con ocho cuentas ficticias (propietario, administrador, operaciones, despacho, seguridad, conductor y dos de cliente), con capturas de antes y después fuera del repositorio.
- Decisiones propias, en ADR-080: quitar la paleta «Buscar» en el portal y usar una clave MFA pública de demostración en `.env.example`.

---

## 2026-12-24 — Pendientes técnicos: auditoría en la transacción, purga y prueba intermitente

- Sesión derivada; rama `claude/pendientes-tecnicos` desde `origin/main` `879588d`, bases locales propias `nci_tx` y `nci_tx_e2e`. Sin tocar la nube.
- Antes de cambiar, un inventario del código dio 155 llamadas de auditoría y solo una dentro de una transacción.
- Decisión propia, registrada en ADR-079: los cortes sobre lo propio (cerrar sesión, retirar consentimientos…) no se revierten si la constancia falla; los de administración sí.
- `ATTACHMENT-E2E-004` se reprodujo fuera de la app con los valores por defecto de Node: 3, 2 y 16 errores `read ECONNRESET` de 200 intentos; con un reintento, 0.
- Se corrió `test:db` con una sola conexión, como en la nube: 3 fallos en `references.db.test.ts`; dos prueban bloqueos entre dos conexiones por diseño y la tercera, ejecutada sola, pasa.

---

## 2026-12-24 — El seed respeta las entregas hechas en ensayos

- Sesión derivada; rama `claude/seed-respeta-entregas` desde `main` `b022cad`.
- Con aprobación del dueño se revisó la nube en modo de solo lectura antes de sembrar: un viaje demo tenía una entrega del 2026-12-23 que el seed habría sacado de revisión.
- Se reprodujo en una base local con el seed anterior y se corrigió.

---

## 2026-12-24 — SEG-08: confirmar la identidad (ADR-078)

- Sesión derivada; rama `feat/seg-08-revalidacion` desde `origin/main` `1f823ab`, bases locales nuevas `nci_seg08` y `nci_seg08_e2e`.
- Las pruebas de BD nuevas se ejecutaron contra el código anterior: 29 de 34 fallaron (las otras 5 fijan lo que no cambia).
- La comprobación anterior de ADR-019 miraba la cuenta y no la sesión; ahora es por sesión y el acceso completo cuenta.
- Las acciones de integraciones, IA, invitaciones y acceso al portal pasan a `ServerForm` para poder pedir la confirmación y repetir el envío.
- El puerto 3000 se compartió con la sesión de datos de demostración (aviso en la carpeta de notas).

---

## 2026-12-24 — Datos de demostración para la entrega completa

- Sesión derivada; rama `claude/demo-entrega-completa` desde `origin/main` `9ec435d`, bases locales propias `nci_demo*`. Sin tocar la nube ni los archivos del acceso o del segundo factor.
- Comprobado antes de cambiar, con el seed anterior: la tarjeta de `TR-0007` decía que no había foto, las firmas eran SVG y no había documentos.
- El PDF generado se revisó a la vista: el dibujo de la firma no tiene defecto; el pie terminaba en dos puntos y se corrigió.
- `next dev` reescribe `AGENTS.md` con un bloque propio de Next; se revirtió y no se incluyó.

---

## 2026-12-23 — Código TOTP de un solo uso (ADR-076)

- Tarea de la sesión coordinadora. Rama `feat/totp-un-solo-uso` desde `origin/main` `49697fa`, base local propia (`nci_totp`), PR sin fusionar.
- Las pruebas de base de datos fallaron antes del cambio (7 de 10: entraban 8 peticiones simultáneas con el mismo código y 4 activaciones a la vez creaban 4 juegos de códigos de recuperación).
- Plan de Neon ensayado en local con un rol sin superusuario: se vio que sin la columna no entra nadie, tampoco las cuentas sin MFA.
- Sin tocar la nube.

---

## 2026-12-24 — Listados paginados y pruebas E2E intermitentes

- Sesión derivada; rama `feat/paginar-listados-e2e-estables` desde `origin/main` `49697fa`, base local nueva `nci_paginas`. Sin tocar la nube ni los archivos del segundo factor.
- Las 9 pruebas de base de datos de la paginación fallaron antes de escribir el código.
- Se reprodujeron las tres pruebas intermitentes repitiéndolas sin reintentos; la causa se leyó en las trazas y se confirmó forzando cada condición.
- El puerto 3000 lo ocupaba otro proyecto del dueño: las repeticiones se hicieron en el 3300.

---

## 2026-12-23 — Foto para aprobar y mensajes revisados (ADR-077)

- Sesión derivada, por las decisiones del dueño del 2026-12-23. Rama `claude/pod-foto-liberada-mensaje-incidente` desde `origin/main` `49697fa`, bases locales propias, PR sin fusionar.
- Las pruebas nuevas se ejecutaron antes de implementar y fallaron.
- Tres pruebas antiguas cambiaron porque describían el comportamiento anterior (aprobar sin foto, mensaje publicado al instante, una sola notificación en el incidente tardío).
- No se tocaron `mfa.ts` ni los listados de contenedores, carga peligrosa o cumplimiento. Se usó ADR-077 porque otra sesión ya usa el 076.

## 2026-12-23 — Cierre de documentos

- La sesión principal informó las fusiones, respaldos, migraciones y comprobaciones de Production del día; se registran como dato suyo.
- Después informó que el dueño probó la huella con su cuenta en Production y funcionó.
- Comprobado aquí solo en Git y GitHub: las fusiones están en `main` (`49697fa`) y no había PR abiertos. PR solo de documentación, sin fusionar.

---

## 2026-12-23 — Huella o llave de acceso (ADR-074)

- Pedido por el dueño (relayado por la sesión coordinadora). Rama `feat/llaves-webauthn` desde `origin/main` `6de6aa8`, base local propia, PR en borrador sin fusionar.
- Las pruebas unitarias y de base de datos fallaron antes de escribir el código. Una revisión independiente del diff no encontró forma de saltarse el segundo factor y sí tres fallos que se corrigieron (llave que podía revivir al reactivar el TOTP, baja imposible sin el teléfono, verificación dependiente de la tabla de llaves). El límite de intentos de las acciones MFA antiguas lo añade el PR #33; aquí las llaves usan sus mismos nombres de límite y no se duplica.
- Queda abierto SEG-07: un código TOTP se puede reutilizar mientras está vigente.
- No probado con un aparato físico. Sin tocar la nube.

---

## 2026-12-23 — Cambio en ruta (ADR-072)

- El dueño aprobó («Sí, con motivo»), respondió las reglas de estados, reconfirmación y visibilidad, y sobre las fotos eligió «entran marcadas» tras saber que la hora del teléfono no se puede garantizar.
- Al revisar el historial se vio que el PDF de entrega del cliente imprimía los eventos internos; el PR #33 lo corrigió a la vez (COD-10) y queda su versión.
- El dueño pidió aceptar también los incidentes en cola del conductor anterior. Sus efectos hacia operaciones y el cliente quedaron apagados a la espera de su decisión.
- Una prueba de #36 dependía de la hora del día (documento vencido «hace una hora»); corregida.
- El dueño decidió «Sí, avisar»: el incidente tardío ya crea el aviso interno a operaciones; el mensaje al cliente sigue sin publicarse.
- Fusionados el #40 y el #37, se trajo `main` (`1e1ecc4`) a #36; chocaban solo los documentos.
- Fusionados el #39 y el #41, se volvió a traer `main` (`81e2548`); chocaban solo los documentos.
- Entró el #42 (Neon y R2) y se trajo `main` (`f014560`); solo guiones y documentos.
- El dueño aprobó y la sesión principal fusionó el #35 (`170115a`); traído `main` a #36. Otra prueba (`MAINT-LEGACY-001`) suponía la primera página; corregida.
- Fusionado el PR #33 en `main`, se trajo a #35 y después a #36. `trip-exceptions` suponía que sus viajes cabían en la primera página; corregida. E2E completa: 191 de 191.

---

## 2026-12-23 — Migración a Neon y R2 (ADR-075)

- Production y Preview apuntan a Neon y R2; detalle, pruebas y vuelta atrás en `docs/NEON_R2_MIGRATION.md`.
- Pendiente del dueño: (Supabase `nci-lct-staging` ya borrado) revisar Fly (antivirus sin responder y posible cobro) y guardar `BACKUP_ENCRYPTION_KEY` fuera del equipo.
- Las migraciones de los PR #34 y #38 deben aplicarse en Neon.

## 2026-12-23 — Guion para regenerar comprobantes sin firma

- Encargo de la sesión principal. Rama `claude/regenerar-pod` desde `57075bc`. Probado con una base y un almacenamiento locales.
- Corrección sobre el #40: el fallo no dependía de compilar la app; faltaba una prueba que comprobara la firma dibujada. Se añadió.

---

## 2026-12-23 — Seguridad registra incidencias (ADR-070)

- El dueño decidió, sobre el PR #33, que el responsable de seguridad sí registra incidencias. Rama `claude/seguridad-reporta-incidencias` desde `9bc3e9d`, con dos pruebas que fallaban antes.
- Sin migración, sin tocar la nube y sin fusionar.

---

## 2026-12-23 — Firma ausente en el comprobante de entrega

- El registro de una E2E completa mostró `signature embed failed`; ya salía en la corrida del PR #33 y no se había leído. Se amplió `EVIDENCE-001`, falló contra `main` y pasa con el arreglo.

---

## 2026-12-23 — D9: app del conductor sin señal (ADR-071)

- Segunda tarea de la sesión principal, aprobada por el dueño. Rama `claude/conductor-sin-senal` desde `6de6aa8`.
- La prueba de reabrir sin señal falló contra el código anterior (no se guardaba nada) y pasa después.
- Sin migración, sin tocar la nube y sin fusionar.

---

## 2026-12-23 — Cierre de pendientes de la auditoría (ADR-070)

- Encargo de la sesión principal. Rama `claude/pendientes-cierre` desde `6de6aa8`. Se registró la fusión del PR #32.
- Inventario de `BACKLOG.md`, «Pendiente» y la auditoría contra el código; cada arreglo con una prueba que fallaba antes.
- Sin migración, sin tocar la nube, sin costos y sin fusionar.

---

## 2026-12-13 — Fusión del PR #29 registrada

- El dueño respondió «Sí, cuando pase»; la sesión principal fusionó (`ed92e49`) con los 5 checks en verde sobre `f56ea0a`. Vercel completó el despliegue. Registro en commit local, para que viaje con el próximo lote. No se empezó otro lote ni se tocó la nube.

---

## 2026-12-13 — Lote 7 (ADR-066)

- El dueño aprobó el lote 7 (relayado por la sesión coordinadora). Rama `fase5/lote7-sin-conexion` desde `origin/main` `641ad3a`, con los registros del PR #28 como primeros commits.
- Nueve pruebas de navegador y tres de base de datos fallaron contra el código anterior antes de corregir. La décima (sesión vencida) se escribió después y no se corrió contra el código anterior. La suite completa destapó que un segundo toque del conductor podía reenviar el paso anterior; se reprodujo (`L7-011`) y se corrigió.
- No se construyó el «cascarón» sin señal (D9 sin decidir). Sin migración, sin tocar la nube y sin fusionar.

---

## 2026-12-12 — Fusión del PR #26 registrada

- El dueño pidió fusionar; `main` = `4d35ae7`, 5 checks en verde, despliegue de Vercel completado. Registro en commit local, para que viaje con el próximo lote. No se empezó otro lote.

---

## 2026-12-12 — Migración de ADR-063 en la nube

- El dueño la aprobó. Respaldo cifrado → verificación → restauración local de prueba → `db:deploy` → comprobación en solo lectura. Sin fusionar y sin desplegar código.

## 2026-12-12 — Lote 4 (parte): dinero y facturación (ADR-063)

- El dueño aprobó el lote 4 (relayado por la sesión coordinadora): FIN-01, FIN-02 y FIN-03, en su rama y PR, sin tocar staging ni Production y sin fusionar. FIN-02 necesitó una migración aditiva, aplicada solo en la base local y avisada antes de abrir el PR.

## 2026-12-12 — Registro de la fusión del PR #25

- PR #25 fusionado en `main` (`9fb6ecc`) a pedido del dueño, con 5/5 checks en verde. Verificación de Production en solo lectura. No se empezó el lote 4.

## 2026-12-12 — Lote 3 (parte): conductor y prueba de entrega (ADR-062)

- Pedido por la sesión coordinadora: COD-01, COD-03, COD-04, COD-05 y CR-01, en su rama y PR, sin migrar ni desplegar. Hecho sin migración (CR-01 usa la columna `rejectedAt` existente).
- La primera E2E completa falló en 1 prueba: el formulario de evidencia se vaciaba tras un rechazo. Corregido (`ServerForm`) y repetida: 144 pasan.

## 2026-12-12 — Fusión de los PR #23 y #24 y arranque del lote 3

- PR #24 (`41139cb`, solo pruebas) y PR #23 (`c1a251a`, lote 2) fusionados en `main` por la sesión coordinadora, con los 5 checks en verde. Production READY (`dpl_Dq4Rv7X6…`); en solo lectura: `/login` 200, `/api/internal/liveness` 200, `/api/internal/health` 503 (antivirus, ya conocido).
- Se arrancó el lote 3 (conductor y prueba de entrega) en la rama `fase5/lote3-conductor`.

## 2026-12-11 — Lote 2 del plan de arreglos: cuentas y consentimiento (ADR-061)

- El dueño pidió «Primero revisa y registra la fusión y luego el lote 2». Se registró la fusión del PR #22 (commit de docs) y se implementó el lote 2 en la rama `fase5/lote2-cuentas`.
- Hecho: SEG-01, SEG-02, SEG-04, SEG-05 (activar MFA cierra otras sesiones), SEG-06, SEG-07 (canje atómico del código de recuperación), CR-07, INT-02, INT-06, INT-11, AUTZ-05. Sin hacer: AUTZ-04/06/07, el resto de SEG-07, SEG-08, y la mitad de SEG-05 que exige MFA verificado en `requireTenantMembership`.
- Nada de nube: sin despliegues, migraciones ni cambios de variables. Pruebas solo contra la base local.
- `pnpm db:reset` no se forzó (Prisma pide consentimiento explícito); se usó `db:seed` en local.

## 2026-12-12 — Duplicados intermitentes de la E2E

- Sesión lanzada por la de auditoría para investigar «strict mode violation» en la app del conductor. Causa: copia oculta del streaming de `loading.tsx`; arreglo solo en pruebas. Se leyeron los logs de CI de `main` y del PR #23.

## 2026-12-11 — Build de producción en CI (ADR-060)

- El dueño aprobó el lote 1 del plan de arreglos («Aprobado») y luego el commit y el PR («Si»). Dependencias al día, E2E contra el build, auditoría estricta, workflows fijados, fuente local y cinco pruebas con localizador ambiguo corregidas.
- Con OK del dueño («Si»): PR #22 fusionado (`0104cd5`, squash) con el CI en verde; Production READY.
- Intento de `pnpm db:reset`: Prisma pidió consentimiento explícito y no se forzó; se usó `db:seed` en la base local.

## 2026-12-11 — Preparar la demostración

- El dueño dijo «Sí, prepárala, pero asegúrate de que todas las funciones funcionen a la perfección». Auditoría de pantallas (136 mediciones, sin errores), búsqueda del botón «Avanzar» lento (no reproducido) y barrido de textos sin tilde. Guía de la demostración y plan de producción.
- Docker estaba apagado al empezar; se encendió.
- Con OK del dueño («Revisa y fusiona»): PR #21 fusionado (`9d3777d`, squash) con el CI en verde; Production READY, `/login` y liveness 200.

## 2026-12-07 — POD del portal en «Documentos autorizados»

- El dueño pidió «Corrige el 403 del POD en el portal». Reproducido con `EVIDENCE-004` (403), corregido en la ruta de documentos del portal (303 y PDF). Publicado en un PR con OK del dueño («si»).
- 2026-12-08, con OK del dueño («Revisa y fusiona»): PR #20 fusionado (`64550a5`, squash) con el CI en verde; Production READY, `/login` y liveness 200. La descarga no se probó con sesión en Production.

## 2026-12-07 — Qué falta para terminar y evidencia visible (ADR-059)

- Revisión del estado a petición del dueño: faltan producción real, antivirus para PDF, respaldos programados, textos legales y pruebas con sesión en la nube.
- Con su visto bueno («Sí, empieza»): rama `fase4/ver-evidencia` desde `origin/main`; operaciones ya ve la evidencia antes de aprobar. Reproducido un 403 previo en el POD del portal (sin corregir). Publicado en un PR con OK del dueño.
- Con OK del dueño («Sí, fusionar», «Revisa y fusiona»): PR #19 fusionado (`4e741c7`, squash) con el CI en verde; Production READY, `/login` y liveness 200. La pantalla nueva no se probó con sesión en Production.

## 2026-12-07 — Fusión del PR #18 (ADR-057)

- Con OK del dueño («Revisar y fusionar #18»): fusionado (`5edbdae`, squash) con el CI en verde; Production READY, `/login` y liveness 200. Solo entra el módulo apagado `navigation_links`; ADR-057 sigue en borrador.
- Registrado en los documentos de estado después del PR #19, también con su OK.

## 2026-12-07 — Fusión del PR #17 (ADR-058)

- Fusionado a `main` (`c521348`) con OK del dueño tras CI en verde; el contenido de `main` es idéntico a la rama probada. Production READY `dpl_A8Agdw…`, `/login` y liveness 200.
- Se fusionó `main` en la rama del PR #18; conflictos solo en los documentos de estado.

## 2026-12-06 — Estimación de ruta y ubicación con el celular (ADR-057)

- Pedido del dueño: conectar con Google Maps o Waze y ver la carga en tiempo real con el celular del conductor. Coordinó `enterprise-software-architect-pro`; `nci-enterprise-architect` y `enterprise-ai-automation-architect` aportaron.
- Investigación en fuentes oficiales (Google, Waze, alternativas, móvil, Ley 81) y lectura del código: la ETA visible es «recogida + 4 h», el mapa es de demostración y no hay pantalla de paradas.
- Construido solo `navigation_links` (apagado). ADR-057 en borrador. Sin cuentas, claves ni costos.
- Con el visto bueno del dueño se abrió el PR hacia `main`, sin fusionar.
- Se abrió Docker Desktop para las pruebas locales.
- Verificado: tsc, lint, 2083 unitarias, 153 de BD, security:check, build. E2E completa: 105 pasan y 10 fallan; tras borrar `.next`, los 9 archivos afectados pasan 57/57.

## 2026-12-06 — Quitar datos inventados (ADR-058)

- Rama `fase4/sin-datos-inventados` desde `origin/main` (`63cd84e`): sin ETA por defecto, formulario para que operaciones la escriba, mapa simulado solo en empresas demo.
- El dueño aprobó quitar la ETA automática de viajes ya creados. Conteo de solo lectura en staging (vía `.env.staging.local`): solo empresas demo, 0 filas reales afectadas; no se modificó nada.

## 2026-12-06 — Recorrido móvil en Production y correcciones táctiles

- Recorrido con la sesión del propietario en Production (escritorio, 530 px y 820 px): sin desbordes, menú «Más» y búsqueda Ctrl+K funcionan. Hallazgos: aviso PWA sobre la barra inferior y objetivos táctiles por debajo de 44 px.
- Rama `fase4/ui-tactil` desde `origin/main` (`f31ca31`): aviso apoyado sobre la barra, botones del aviso a 44 px, mínimo táctil 44 px. Verificado con tsc, lint, 2073 unitarias, build y una maqueta con el CSS compilado a 375/820/1280 px. E2E y BD locales no ejecutadas (sin base local en marcha): las corre el CI.

## 2026-07-09

- Se inspecciono un workspace vacio salvo `.git`.
- Se creo una app Next.js App Router.
- Se instalaron dependencias locales: Prisma, Argon2, Zod, nodemailer, AWS SDK S3, PDFKit, Vitest, Playwright.
- Se definio infraestructura Docker local.
- Se creo modelo Prisma multitenant y migracion inicial.
- Se implementaron auth, autorizacion, pantallas y seed demo.
- Se ejecutaron verificaciones de codigo.
- Docker Compose quedo bloqueado porque el daemon de Docker no estaba corriendo.

## 2026-07-09 Runtime Validation

- Docker Desktop estaba activo y Docker Compose v5.0.2 disponible.
- `pnpm local:up` fallo inicialmente porque `localhost:5432` estaba ocupado.
- Se cambio el puerto host de PostgreSQL del proyecto a `5433` mediante `POSTGRES_HOST_PORT`, manteniendo `5432` dentro del contenedor.
- PostgreSQL, MinIO y Mailpit quedaron saludables.
- Se aplico la migracion inicial contra PostgreSQL real.
- Se inicializo bucket MinIO `nci-logistics-local`.
- Se corrigio `prisma/seed.ts` para cargar `.env.local`.
- Seed paso dos veces y no genero duplicados en claves criticas.
- Se corrigio login de usuarios cliente para redirigir al portal del tenant.
- Se agregaron pruebas E2E de aislamiento multitenant, aislamiento entre clientes y restriccion de viajes del conductor.
- Mailpit recibio correo de prueba.
- MinIO recibio objeto demo bajo prefijo de tenant y nego acceso publico sin firma.
- `pnpm test:e2e` paso con 6 pruebas.
- `pnpm verify` paso completo.

## 2026-07-09 End-to-End Workflow

- Se agregaron migraciones para `trip_assignments`, estado de prueba de entrega e idempotencia de solicitudes de cliente.
- Se implemento solicitud operacional completa desde portal cliente.
- Se implemento conversion a viaje, asignacion con validaciones y bitacora de asignaciones.
- Se implemento evidencia de conductor con upload real a MinIO, firma digital e incidencia visible al cliente.
- Se implemento aprobacion de evidencia, generacion de POD PDF, documentos customer-visible y signed URLs.
- Se agregaron rutas API para POD y documentos autorizados con aislamiento tenant/customer.
- Se agrego E2E serial del flujo solicitud -> viaje -> asignacion -> conductor -> incidencia -> evidencia/firma -> aprobacion -> POD -> cierre -> cliente.
- Se agregaron pruebas negativas para tenant cruzado, cliente cruzado y conductor no asignado.
- `pnpm test:e2e` paso con 10 pruebas.
- `pnpm verify` paso completo despues de seed doble.

## 2026-07-09 Rediseño UI/UX integral

- Auditoría visual con screenshots de referencia (docs/UI_UX_AUDIT.md, docs/ui-audit/).
- Sistema de diseño: tokens semánticos CSS (Tailwind 4 @theme), tipografía Geist local (geist@1.5.1), iconografía Lucide, componentes UI reutilizables y estados del dominio en español.
- Shells por perfil: sidebar colapsable persistente + drawer móvil + topbar; DriverShell móvil-primero con indicador real de conectividad.
- Rediseño de home, login, 404/error, panel de plataforma, centro de control, configuración, portal cliente y PWA conductor; loading.tsx con skeletons por ruta.
- Centro de control: lista operativa de viajes activos con acciones contextuales al estado + historial separado (corrige fallo E2E baseline por take:20 con datos acumulados); rechazo de evidencia con motivo expuesto en UI.
- Animaciones CSS discretas con prefers-reduced-motion (ADR-006, docs/ANIMATION_GUIDELINES.md); sin librería de animación.
- Correcciones: ids únicos con useId en campos repetidos por tarjeta, buttonStyles extraído a módulo puro, minmax(0,fr) en grids con tablas, firma sin trazo demo.
- `pnpm verify` paso completo; `pnpm test:e2e` paso 10/10; verificación a11y/reduced-motion por script; 0 errores de consola en 4 viewports.

## 2026-07-09 Offline-first driver + security hardening

- Migración `20260709180000_offline_sync_and_rate_limit`: tablas `offline_command_receipts` y `rate_limit_buckets`.
- Modelo offline cliente (IndexedDB) aislado por owner con backoff exponencial, `useSyncExternalStore` y provider por conductor.
- Endpoint `POST /api/t/[tenantSlug]/driver/sync` con Origin check, rate limit persistente, idempotencia por `payload_hash` y auditoría de manipulación (`PAYLOAD_TAMPERED`).
- Whitelist server-side de acciones offline y transiciones por rol DRIVER; máquina de estados reutilizada.
- Firma real embebida en el POD PDF con `pdfkit.standalone` y data URL PNG validado por longitud mínima.
- SignaturePad inicia sin trazo demo, con marca digital de captura.
- Headers de seguridad globales en next.config.ts (CSP, nosniff, X-Frame, Referrer-Policy, Permissions-Policy, COOP/CORP).
- Service worker v2 con blocklist de rutas privadas (`/api`, `/platform`, `/t/`) y hosts MinIO.
- Uploads validan magic bytes; signed URLs con TTL 60 s y Content-Disposition attachment.
- Logger centralizado con redacción; códigos de error seguros.
- `nodemailer` 7 → 9.0.3 (parches SMTP command injection y CRLF).
- Scripts nuevos: `pnpm security:check`, `pnpm security:test`, `pnpm security:audit`.
- Documentación: THREAT_MODEL, OFFLINE_ARCHITECTURE, OFFLINE_SECURITY, SECURITY_HARDENING, SECURITY_CHECKLIST, INCIDENT_RESPONSE, ADR-007, ADR-008.

## 2026-07-10 Auditoría independiente + remediación P0/P1

- Auditoría independiente (docs/CLAUDE_SECURITY_AUDIT.md) con 8 hallazgos + 3 análisis de dependencia. Plan (docs/SECURITY_REMEDIATION_PLAN.md) commiteado antes de tocar código.
- VULN-001 (P0): race en offline sync corregida con receipt-first transaction.
- VULN-002 (P1): signIn revoca sesión previa del mismo navegador (mitigación de fixation).
- VULN-003 + VULN-004 (P1): flujo completo de recuperación de contraseña con Mailpit, token con hash SHA-256, TTL 20min, un solo uso, revocación de tokens previos, rate limit doble, invalidación de todas las sesiones tras reset.
- VULN-005 (P1): página /account/sessions con SessionSummary (sin hashes ni User-Agent completo), acciones cerrar-una/otras/todas.
- VULN-007 (P2): currentServerState eliminado en respuestas ASSIGNMENT_CHANGED.
- VULN-DEP-001 (P1): @aws-sdk/client-s3 → 3.1083.0 cerró 7 advisories (incluye 1 crítica y 4 altas).
- VULN-DEP-002 y VULN-DEP-003: documentadas como NOT_REACHABLE en docs/DEPENDENCY_REACHABILITY.md.
- Nueva migración 20260710080000_session_metadata_and_reset_revocation (user_agent, ip_hash, last_seen_at, revoked_at, requested_ip_hash).
- 5 comprobaciones estáticas nuevas en pnpm security:check (15/15).
- 28/28 unit tests + 23/23 E2E (incluye 4 SEC-AUTH nuevos).
- ADR-009 (rotación/revocación) + ADR-010 (recuperación).

## 2026-07-12 Observabilidad y monitoreo operativo

- Auditoria de 20 gaps de observabilidad (OBS-001 a OBS-020) documentados en OPERABILITY_AUDIT.md.
- Request ID por request via middleware de Next.js (X-Request-ID).
- Logger estructurado con 8 niveles, salida JSON, 30+ claves sensibles redactadas automaticamente.
- AppError con categorias y codigos seguros. error.tsx muestra digest sin detalles internos.
- Health checks para PostgreSQL, Prisma, MinIO, ClamAV, Mailpit con timeout de 5s.
- Metricas operativas: 19 queries paralelas (tenants, usuarios, sesiones, MFA, viajes, archivos, offline, backups, alertas).
- Alertas con deduplicacion (dedupeKey), cooldown por severidad, notificacion via Mailpit.
- Job runner con runObservedJob() que persiste en tabla JobRun.
- PWA telemetry endpoint con allowlist estricta, rechazo de base64/data URLs, rate limit 10/min.
- Dashboard de estado en /platform/system-status (14 secciones, role-gated + MFA).
- 4 API endpoints internos (health, liveness, readiness, metrics).
- Prisma migration con 4 tablas y 4 enums nuevos.
- 6 scripts operativos (ops:health, ops:readiness, ops:metrics, ops:alerts:test, ops:jobs:list, ops:status-report).
- 12 security checks nuevos (48 total).
- 20 E2E tests nuevos (66 total).
- 38 unit tests de observabilidad.
- Documentacion: ADR-021, ADR-022, OBSERVABILITY_ARCHITECTURE, HEALTH_CHECKS, ALERTING_POLICY, OPERATIONAL_RUNBOOK.

## 2026-11-12 Auditoría y remediación P0 del núcleo operativo (ADR-035)

- Auditoría de solo lectura: arquitectura, auth, multitenant, lógica de viajes, finanzas y
  documentación. Hallazgos priorizados P0, P1 y P2.
- Cancelación con motivo; `DELIVERY_FAILED` con reintento o retorno; espera en origen
  opcional; reasignación hasta `DRIVER_CONFIRMED`.
- Máquina de estados de solicitudes: pedir información, rechazar, responder, enviar
  borrador, cancelar (`statusReason` visible al cliente).
- `ActionResult` + `ActionForm`: mensajes de bloqueo en lugar de `return;` silenciosos.
- Bloqueo optimista en las transiciones online y offline, en la evidencia y en las
  solicitudes; `FOR UPDATE` en la asignación.
- Rechazar evidencia devuelve el viaje a `EVIDENCE_PENDING`.
- Cerrado el bypass de aceptar o anular una recomendación de conductor.
- Migración aditiva `20261112120000_trip_exceptions_and_request_reasons`.
- Verificación:
  - typecheck, lint 0/0, 317 tests unitarios, `security:check` 77/77, build;
  - 6 E2E nuevos;
  - `offline-sync` 9/9.
- Hallazgos de entorno documentados en `VERIFICATION_LATEST.md`: seed vencido, 246 viajes
  acumulados que tumban el dev server, carrera de login en un helper E2E.

## 2026-11-12 Seed renovable y limpieza de datos E2E

- Causa raíz del seed vencido: los `upsert` de cumplimiento y contenedores usaban
  `update: {}`, así que re-sembrar no refrescaba las fechas relativas. Ahora las refrescan.
- Nuevo `scripts/e2e-cleanup.ts` (`pnpm e2e:cleanup`, dry-run por defecto). Aplicado tras
  un `pg_dump`: 295 viajes E2E y sus dependencias borrados; 142 objetos de MinIO.
- ClamAV local levantado (estaba detenido desde hace 3 meses).
- E2E completa: el dev server ya no se cae; E2E-FLOW-001 pasa con ClamAV. Los fallos
  restantes son todos la carrera de hidratación de los helpers `login`.

## 2026-11-12 Helper de login compartido y suite E2E en verde

- `tests/e2e/helpers/auth.ts` reemplaza 11 helpers duplicados (−190 líneas). Espera la
  hidratación del formulario: antes el `fill` temprano se perdía y el envío salía con el
  usuario por defecto (`platform@nci.local`) o se quedaba en `/login`.
- FILE-SEC-004/008 y PHOTO-SYNC/PHOTO-EXIF dejan de depender de datos sobrantes.
- Suite completa: 103/103, sin reintentos ni omitidos.

## 2026-11-13 Staging en la nube (ADR-036) y rediseño "Manifiesto del istmo"

- El dueño autorizó: GitHub público, Supabase (US$10/mes, us-east-1), Vercel (team Web
  Studio), ClamAV en Fly.io (unos US$12,70/mes) y rediseño de la cara pública y el portal.
- `APP_ENV`, `HttpAntivirusProvider`, gateway ClamAV, storage S3 configurable, health
  checks de nube, seed con secretos propios fuera de local, `binaryTargets` para Vercel.
- Supabase creado, migrado con el rol `nci_app`, endurecido y sembrado. Ataque por la Data
  API rechazado.
- Corregido: `override: true` de dotenv que redirigía `DATABASE_URL` a local en silencio.
- Rediseño aplicado y revisado en el navegador; corregidos 3 defectos visuales. Suite E2E
  101 + 2 flaky / 103.

## 2026-11-13 Auditoría de producción y endurecimiento (ADR-037)

- Auditoría de solo lectura con 6 lentes y verificación adversarial; 5 grupos de agentes
  implementaron las correcciones en archivos disjuntos y 2 revisores por grupo las revisaron.
- Integración: corregidos 28 problemas de revisión (test de MFA, bypass de creación de usuarios,
  guard de `db:reset`, visibilidad de documentos del cron y de las fotos offline, detección del POD
  por clave, avisos de invitaciones y usuarios, semilla coherente con el flujo de evidencia).
- Respaldo cifrado de Supabase staging y simulacro de restauración real en un Postgres local.
- Verificación: typecheck, lint, 596 unitarios, build, E2E 102 + 1 intermitente de 103.
- Las conexiones de Vercel, Supabase y Resend se desconectaron de la sesión; las claves de terceros
  quedaron pendientes del dueño.

## 2026-11-16 — Fase 1 de simplificación (ADR-038)

- Análisis de producto, diseño y revisión adversarial (5 lentes) previos; cimientos (esquema/migración, permisos, librerías, kit de UI) y luego pantallas y acciones: clientes, flota, lugares, tipos de servicio, Nuevo viaje, equipo opcional, Primeros pasos.
- Correcciones a lo existente: `DRIVER` sin ficha, portal (viewer y solicitudes de operaciones), `TableRow`, desborde móvil.
- Verificado: tsc, eslint, 1806 tests, security:check, build, E2E completa 101 + 3 flaky. Pendiente: acceso al portal, importación CSV, conductor usable, pruebas con BD real.
- Segunda parte: importación CSV (panel/acción), acceso de clientes al portal con correo de un solo uso, alta de conductor sin pantalla de error y vínculo conductor↔cuenta; E2E nuevos (CSV, portal, conductor) y 1822 tests. Código en la rama `feat/fase1-catalogos-nuevo-viaje`.

## 2026-11-16 — Pruebas con base de datos real (ADR-038)

- Nueva suite `pnpm test:db` (`vitest.db.config.ts`, `tests/db/`): 47 pruebas contra PostgreSQL local con tenants descartables `zz-db-*`, y guarda de destino (`scripts/lib/db-test-guard.ts`) que bloquea hosts remotos, pooler, perfiles distintos de `local` y nombres de base de staging/producción.
- Cubre referencias y bloqueo del tenant (incluida la forma real del `P2002`), carreras en los límites de plan, importación CSV, consultas de lectura y la migración de la Fase 1. Se verificó que las pruebas fallan cuando se rompe el código (7 mutaciones, 7 detectadas).
- Error real encontrado y corregido en `import-apply.ts`: una fila de clientes podía perderse en silencio por un código explícito repetido; ahora se evita y, si ocurre, se revierte con un mensaje claro.
- Verificado: tsc y eslint limpios, 1841 tests, `security:check`, `test:db` 47/47, E2E `csv-import` 2/2. Sin commit de esta tanda.

## 2026-11-16 — Invitaciones al equipo y comprobación de seguridad (ADR-038)

- El correo de invitación llevaba a `/invitacion/<token>`, que no existía. Implementada la página y la acción: cuenta nueva con contraseña propia o cuenta existente solo con su sesión, enlace de un solo uso atómico, sin escalada de rol, `/login?next=` estricto, `ServerForm` para no perder lo escrito.
- Hallazgo: `security-check.ts::grepMissing` fallaba por sintaxis de shell y varias comprobaciones pasaban en vacío; corregido (sin shell, falla si grep falla) y comprobado con un `fetch(` plantado.
- Verificado: tsc, eslint, 1876 tests, `test:db` 60/60, E2E invitaciones 3/3, `security:check`, `pnpm build`, mutaciones 7/7 y revisión visual (escritorio y 375 px). Sin repetir la E2E completa.

## 2026-11-16 — E2E de acceso y hora de la empresa (ADR-038)

- E2E nuevas de roles, aislamiento entre empresas y límites de plan (4 pruebas, 4 mutaciones detectadas). E2E completa de regresión: 114 pasan + 3 flaky preexistentes, 0 fallos.
- BIZ-08 corregido: el motor de recomendación de conductores, el contexto de IA, operations-insights y el cupo diario del copiloto leían día/hora de la zona del servidor; ahora usan Panamá (helpers en `datetime.ts`). Pruebas con 5 zonas de proceso y con BD real.
- Verificado: tsc, eslint, 1887 tests (UTC y Panamá), `test:db` 62/62, `security:check`, `pnpm build`.

## 2026-11-16 — Despliegue de la Fase 1 a staging (ADR-038)

- El dueño autorizó el despliegue ("Sí, desplegar"). Orden seguido: uso frente a plan (solo lectura) → backup cifrado verificado y restaurado en una base local descartable → `pnpm db:deploy` (solo `20261115181215_…` pendiente) → comprobación de RLS/privilegios en solo lectura → escaneo de secretos del parche → push de la rama → Preview de Vercel verificado (health `HEALTHY`, `/invitacion/[token]` responde con la base migrada, sin errores en logs).
- Hallazgo ajeno a la fase: caída transitoria del gateway ClamAV de Fly (health 503 ~1 minuto, recuperado solo). Sin acceso al panel de Fly no se investigó la causa.
- No se tecleó ninguna credencial en el sitio; los flujos con sesión quedan para recorrido manual. La fusión a `main` queda pendiente de confirmación. Los secretos de `.env.staging.local` se cargaron solo en el entorno de los procesos, sin imprimirlos.

## 2026-11-16 — PR #1 y fusión a main (ADR-038)

- Se abrió el PR #1 hacia `main` (el repo solo ejecuta CI con PR o push a `main`). Lint/typecheck/test/build y la auditoría de dependencias pasan; la E2E de GitHub falla por una causa previa: la imagen `minio/minio` ya no se puede descargar (así falla `main` desde el 2026-11-13). Se corrigió `ci.yml` (el job de auditoría no definía `DATABASE_URL`) y se propuso una tarea aparte para reparar el CI de E2E.
- Con la aprobación del dueño se fusionó con un merge commit (`f8d5b3d`) pese a la E2E de GitHub en rojo. La E2E completa local de la Fase 1 (114 pasan + 3 intermitentes preexistentes, 0 fallos) es anterior a la corrección de hora y no se repitió.

## 2026-12-03

- Diagnóstico: Production degradada por ClamAV (Fly.io trial terminada); no se tocó infraestructura ni costos.
- Fase 2, corte 1 (ADR-039) en `feat/fase2-simplificar`: navegación en seis secciones, módulos opcionales por `TenantFeature` (sin migración), guardas 404 en páginas/PDF/CSV, interruptor en Configuración. Verificación en `VERIFICATION_LATEST.md`; E2E selectivas 20/20; completa pendiente.

## 2026-12-03 — Tarifario y «Listo para facturar» (ADR-042)

- Dominio puro de dinero en centavos, 2 tablas aditivas con CHECK, acciones de servidor autorizadas y auditadas, página, CSV y menú. 7 pruebas con BD real y 2 E2E nuevas. E2E completa 120 + 1 intermitente + 1 omitida, 0 fallos. Sin despliegue.

## 2026-12-03 — Tablero de despacho en columnas

- `/trips?vista=tablero` (ADR-039 punto 15), con helper puro, componente y E2E PHASE-002. Sin base de datos nueva.

## 2026-12-03 — Almacén S3 de CI (ADR-041)

- MinIO ya no se puede descargar; se probó y adoptó Adobe S3Mock en compose y en `e2e.yml`, con ClamAV en el workflow. Verificado en local con 47 E2E; falta ver el CI de GitHub.

## 2026-12-03 — Fase 2, corte 2

- Se bloquearon las server actions de módulos apagados, se añadieron fases de despacho (`?fase=`), bandeja de atención, perfiles visibles de usuario y se corrigió el desborde móvil del Resumen.
- Verificación: tsc, eslint, 1911 tests, `test:db` 66, `security:check`, build, E2E completa 115 + 4 intermitentes, 0 fallos.
- Se redactó ADR-040 (propuesta de Fase 3). Sin despliegue ni fusión.

## 2026-12-04 — Migración ADR-042 aplicada en staging

- Con el OK del dueño: respaldo cifrado `2026-12-04_01-51-54` (verificado y restaurado en Postgres local descartable), `pnpm db:deploy` (1 migración), RLS activado en `rate_cards` y `trip_billing_marks` (72/72 tablas; 0 privilegios `anon`/`authenticated`).
- Preview READY (liveness 200, lectura de BD OK); health 503 sin causa confirmada. Nada fusionado ni desplegado a Production.
- PR #2 fusionado a `main` (`09204cf`) con CI en verde; Production READY (liveness 200; health 503 como antes).
- Decisión del dueño: no usar Fly.io; ClamAV queda apagado en staging (opción 1). Registrado como addendum en ADR-036; sin cambios de código.

## 2026-12-04 — Verificación de `main` y refresco de docs

- Sobre `main` (`01db40a`): `tsc --noEmit` y `eslint . --max-warnings=0` sin salida de error; Vitest 1922 pasan en 99 archivos.
- `docs/CURRENT_STATE.md` actualizado (PR #2 fusionado, CI E2E ya arreglado, subidas en cuarentena sin antivirus). Sin cambios de código.

## 2026-12-04 — Seguimiento para el cliente final y posición del conductor (ADR-043/044)

- Con las respuestas del dueño se construyó en `feat/fase3-seguimiento-posicion`: enlace público de seguimiento, correos de hitos, consentimiento y posición puntual del conductor, módulos apagados por defecto y migración local. ADR-043 y ADR-044 escritos; ADR-042 marcado como confirmado.
- Verificación: tsc, eslint, 1969 unitarias, 90 de BD, security:check, build, E2E nuevo 2/2 y E2E completa 117 + 4 intermitentes + 1 fallo (SEC-AUTH-002) que pasa 4/4 en aislado.
- Incidente de entorno: Docker apagado y puerto 3000 ocupado por un render de Remotion de otro proyecto; se resolvió esperando y arrancando el servidor propio (sin matar procesos ajenos).
- Nada fusionado ni desplegado a Production.
- Con el OK del dueño («Sí, fusionar») se fusionó el PR #3 a `main` (`9b96382`); Production READY, liveness 200, sin errores de runtime.
- Con el OK del dueño se aplicó la migración en staging: respaldo cifrado `2026-12-04_15-11-21` (verificado y restaurado), `db:deploy`, RLS 76/76 y 0 privilegios `anon`/`authenticated`. CI del PR #3 en verde (incluida la E2E de GitHub).

## 2026-12-04 — «Servicios por vencer» (ADR-045)

- Tras fusionar el PR #3, se eligió el pendiente de mantenimiento preventivo del backlog: aviso de servicio vencido o por vencer (30 días) usando los campos `nextServiceAt`/`nextServiceKm` que ya existían. Sin migración, sin IA, sin correos.
- Hecho en `feat/fase4-servicios-por-vencer`: regla pura `computeServicesDue`, `getServicesDue(tenantId)`, tarjeta en `/maintenance`, aviso en la bandeja del Resumen (módulo encendido + permiso) y arreglo del desborde móvil de `/maintenance`.
- Una revisión independiente halló un defecto alto (completar la orden que cubría el servicio hacía reaparecer el aviso) y cuatro menores; se corrigieron todos con pruebas de regresión y el E2E ahora completa la orden.
- Verificación: tsc, eslint, `security:check`, `pnpm build`, 1986 unitarias, 95 de BD, E2E MNT-DUE-001 (con ciclo completo) y regresión 19 + 1 intermitente conocida. El dueño aprobó y el PR #4 se fusionó (squash, `4f6bc56`): CI de GitHub 5/5 (incluido E2E) y Production READY; sin migración.
- Observación: SEC-AUTH-002 falló en la corrida completa local (pasa 4/4 en aislado y el E2E de GitHub pasó); atribuido a carga del entorno (renders de Remotion en la misma máquina), no reproducido como causa.

## 2026-12-04 — Rentabilidad por activo (ADR-046)

- Tras fusionar el PR #4, se tomó el pendiente «rentabilidad por equipo/conductor» del backlog. Al revisarlo, la pantalla ya cubría conductor y vehículo, así que se atacaron los huecos reales: conductor agrupado por nombre (fusionaba homónimos), ausencia del remolque/chasis y mantenimiento sin descontar.
- Hecho en `feat/fase4-rentabilidad-equipo-conductor`: módulo puro `asset-profitability`, consulta con `groupBy` de mantenimiento en BD, tablas en pantalla y PDF, aviso de código sin activo, arreglo de desborde móvil.
- Una revisión independiente no halló nada alto; se corrigieron 2 medios (mantenimiento truncado por tope de filas; código libre sin atribuir) y los bajos relevantes. Un falso positivo propio: el PDF parecía accesible al despachador, pero era la redirección que Playwright seguía; con `maxRedirects: 0` queda confirmado que no.
- Verificación: tsc, eslint, `security:check`, `pnpm build`, 1996 unitarias, 100 de BD, E2E FIN-ASSET-001 y regresión 17 + 4 intermitentes conocidas. El dueño aprobó y el PR #5 se fusionó (squash, `214f6cc`): CI de GitHub 5/5 (incluido E2E) y Production READY; sin migración.

## 2026-12-04 — Rentabilidad por periodo (ADR-047)

- Tras fusionar el PR #5 se tomó el filtro por fechas de la rentabilidad (pendiente declarado en ADR-046).
- Hecho en `feat/fase4-rentabilidad-periodo`: módulo puro `period.ts` (días de Panamá, intervalo `[desde, hasta)`), filtro en `getTenantProfitability` (viajes por `scheduledAt`, mantenimiento por `completedAt`), selector y formulario de rango en pantalla, mismo periodo en PDF y CSV.
- Revisión independiente: sin hallazgos altos; el medio era que un periodo inválido en una descarga entregaba todo el historial sin avisar (ahora 400); se añadieron pruebas de bisiesto y de los bordes de rango, se corrigió una aserción de aislamiento que no podía fallar y el año máximo pasó a 2998.
- Verificación: tsc, eslint, `security:check`, `pnpm build`, 2010 unitarias, 104 de BD, E2E FIN-PERIOD-001 y regresión (19 + 3 intermitentes conocidas).

## 2026-12-04 — Código de activo validado contra la flota (ADR-048)

- Tras fusionar el PR #6 el dueño pidió seguir con la recomendación: validar el código de la orden de mantenimiento contra la flota al crearla. Motivo de fondo hallado: la guarda de asignación compara `assetCode` de forma exacta, así que una orden con «vh-1» o un código inexistente no bloqueaba nada.
- Hecho en `fase4/maintenance-asset-validation`: módulo puro `asset-code.ts`, consulta acotada por tenant, acción con `ActionResult` + `ServerForm` (el texto escrito no se pierde), `<datalist>` con la flota, auditoría con `typedAs`. Corregida de paso la casilla «Bloquea el equipo» desmarcada, que se ignoraba.
- Verificación: tsc, eslint, 2020 unitarias, 109 de BD, E2E MAINT-ASSET-001 y `service-due` (actualizado para crear el vehículo en la flota).

## 2026-12-05 — Órdenes antiguas con código libre (ADR-049)

- Tras fusionar el PR #7 el dueño pidió continuar; se tomó el pendiente que dejó ADR-048: las órdenes antiguas con código mal escrito seguían sin bloquear.
- Hecho en `fase4/maintenance-legacy-codes`: guarda de asignación y set de bloqueados sin distinguir mayúsculas/espacios, aviso «Órdenes con activo desconocido» con corrección en sitio (solo huérfanas, auditada, escritura condicionada), una sola normalización de códigos en todo el módulo.
- Revisión independiente: sin hallazgos altos; 3 medios corregidos (corrección sin comprobar huérfana en servidor, normalizaciones distintas, tope en la guarda).
- Verificación: tsc, eslint, build, security:check, 2023 unitarias, 120 de BD, E2E de mantenimiento 6 de 6 (+1 intermitente conocida que pasa al repetir).

## 2026-12-05 — Rentabilidad sin cifras parciales silenciosas (ADR-050)

- Tras fusionar el PR #8 el dueño pidió continuar; se tomó el riesgo declarado en ADR-046/047: el tope de 10 000 líneas cortaba la rentabilidad sin avisar.
- Hecho en `fase4/finance-line-cap`: lectura por páginas con llave por `id`, tope 50 000 (pantalla) / 20 000 (descargas), `truncated`, aviso en pantalla y 422 en PDF/CSV, desempate estable de márgenes iguales. Medido: 30 000 líneas ~2,6 s.
- Revisión independiente: sin hallazgos altos; corregidos cursor frágil, tope de descargas, opciones ≤ 0, desempate y una prueba débil. El índice de `Trip` queda pendiente (requiere migración y OK del dueño).
- Verificación: tsc, eslint, build, security:check, 2023 unitarias, 127 de BD, E2E finance 2/2.

## 2026-12-05 — Índice de viajes por fecha programada (ADR-051)

- El dueño pidió continuar con el resto del proyecto. Los pendientes restantes exigen migración o decisión del dueño; se preparó el más pequeño y de bajo riesgo: índice `(tenantId, scheduledAt)` en `Trip` (pendiente declarado en ADR-047/050).
- Hecho en `fase4/trip-scheduled-index`: migración aditiva generada y aplicada solo en la base local, prueba de BD que verifica el índice, ADR-051. No se tocó staging.

## 2026-12-05 (continuación) — E2E de la guarda con orden antigua

- Nuevo `tests/e2e/maintenance-legacy-guard.spec.ts`; comprobada con una mutación que la hace fallar.
- `panama-modules.spec.ts`: aserciones endurecidas contra la copia oculta del streaming (ya no intermitente en 2 pasadas sin reintentos).
- Sin cambios de producción, sin migraciones. Fusionado con OK del dueño (PR #11, `68f270e`); CI 5/5; Production READY, `/login` y liveness 200.

## 2026-12-05 (continuación) — Aviso por kilometraje y FK diferida

- Se evaluó la clave foránea orden→activo: no aporta hoy (códigos inmutables, activos no se borran) → ADR-052 la difiere con disparadores.
- Se construyó el aviso por km (ADR-053) en `fase4/service-due-km`: columnas de odómetro, regla, registro manual y automático, UI, pruebas y revisión independiente. Migración solo local.
- Con OK del dueño ("Migrar y fusionar"): respaldo verificado → migración en staging → comprobación RLS → PR #12 fusionado (`ae14012`); Production READY.

## 2026-12-05 (continuación) — Alternativa gratuita a ClamAV: reconstrucción de imágenes

- El dueño preguntó por alternativas sin costo al antivirus en Fly.io; se recomendó reconstruir las imágenes en la app (opción A) y respondió «Sí, prepararlo».
- Rama `fase4/image-cdr`: `image-cdr.ts` (sharp), reconstrucción en `validateUploadedFile`, liberación sin antivirus tras interruptor apagado por defecto, cron con imágenes primero, chequeo de salud `image_cdr`, ADR-054, pruebas unitarias/BD/E2E con mutaciones.
- Hallazgo durante las pruebas: el PNG de 1×1 usado en fixtures tenía CRC inválido; ahora se rechazaría y se reemplazó en la E2E de flujo.
- No fusionado: cambia el control de ADR-011 y redespliega Production.
- Con OK del dueño («Sí, fusionar») y CI 5/5 verde: PR #13 fusionado (`836bab1`). Production READY; `image_cdr` sano en Vercel (el health solo reporta `clamav`). Interruptor sin encender.
- Con OK del dueño («Sí, encenderla»): variable `IMAGE_CDR_RELEASE_WITHOUT_AV=true` creada en Vercel (Production y Preview) y Production redesplegada desde `35f3f50`. Sin acceso SQL a staging desde esta sesión (permiso denegado), así que no se contaron las fotos atascadas.
- Revisión tras el cron programada para el 2026-12-06 a las 04:15 hora de Panamá (tarea `nci-lct-revisar-cron-cdr`; deja un commit local sin push).
- Recorrido con sesión en Production (Chrome, `owner@panatruck.local`): viaje TR-0011 creado → asignado → 9 estados → evidencia con foto → aprobada con POD → cerrado → «Listo para facturar» con una tarifa de prueba. Cinco hallazgos en BACKLOG; sin cambios de código. Por seguridad el dueño pegó la contraseña y el código MFA (copiados al portapapeles por script, sin mostrarlos).

## 2026-12-05 (continuación) — Hallazgos de interfaz del recorrido (ADR-055)

- El dueño respondió «Sí, corregir». Rama `fase4/ui-hallazgos`: tildes/eñes (~900 literales, script con el compilador de TypeScript), fechas día/mes en hora de Panamá, estado de archivos de evidencia sin liberar en la tarjeta del viaje, `prefetch={false}` en `/trips`, ADR-055.
- Pruebas unitarias y E2E que buscaban texto sin tilde actualizadas; se evitó tocar enums, URL, CSV y datos de ejemplo. Revisión independiente: 1 media, 1 baja y palabras sueltas, corregidas.
- Verificación: tsc, eslint, 2068 unitarias, 148 de BD, security:check, build y E2E 134/136 (2 intermitentes que pasan al reintento). Una primera tanda E2E se descartó por solapamiento de dos corridas.
- Sin commit ni PR todavía; el dueño pidió además un rediseño premium (sesión aparte).
- Con OK del dueño («Si»): PR #14 fusionado (`df3c6fd`, squash) tras CI 5/5; Production READY, `/login` y liveness 200. Solo se comprobó el login en Production; fechas y bloque de archivos sin liberar sin ver allí.

## 2026-12-06 — Auditoría de interfaz y rediseño responsive (ADR-056)

- Sesión derivada de la que cerró ADR-055. Trabajo en un worktree aparte (`../logistic-ui-premium`, rama `fase4/ui-premium`) para no pisar la E2E que corría en la carpeta principal; sin tocar `main` ni Production.
- Auditoría con `scripts/ui-audit.ts` (propietario/operaciones, despachador, conductor, portal; 4 anchos). Antes: 7 pantallas con desborde a 375 px; botones a 16 px/400; objetivos de 20–34 px; campo de fecha del portal superpuesto; cabecera del conductor cortada; `/trips` lento solo en desarrollo.
- Preguntas al dueño: identidad → «Refinar la actual»; estructura → marcó barra inferior, tablas como tarjetas, búsqueda global y «Solo lo ya hecho» (contradictorio; se construyeron las tres).
- Perfil de plataforma no auditado con sesión (MFA en la cuenta demo).

- Cierre: se detuvo el `pnpm dev` de la carpeta principal (puerto 3000, con visto bueno de la sesión que lo lanzó) y se corrió la E2E completa una sola vez desde el worktree: 134 pasan + 2 intermitentes, 0 fallos (14,5 min). Primer intento sin `.env.local` cargado falló en `global-setup` (sin `DATABASE_URL`); no cuenta. Resto de verificaciones repetidas tras el rebase sobre `main` `df3c6fd`: tsc, lint, 2073 unitarias, 153 de BD, security:check, build.

## 2026-12-12 — Lote 5 del plan de arreglos (ADR-064)

- Sesión derivada; rama `fase5/lote5-cumplimiento` desde `origin/main` `4d35ae7`, con el registro del PR #26 como primer commit.
- Pruebas primero: unitarias y 7 de navegador fallaron contra el código anterior antes de corregir.
- Al probar la aprobación hazmat apareció un defecto del propio cambio: el desplegable de estado quedaba en «Cancelada»; corregido y cubierto por HAZ-001.
- Migración aditiva aplicada solo en la base local. Sin cambios en la nube ni fusiones.

## 2026-12-13 — Fusión del lote 5 (PR #27)

- Antes de fusionar, la sesión principal leyó en la nube (solo lectura, con autorización) los documentos: 12, solo en empresas demo, 0 «Pendiente».
- Con OK del dueño («Sí, migra y fusiona»), la sesión principal respaldó, aplicó `20261212200000_container_free_days` y fusionó (`4e65308`). Esta sesión solo registró el resultado.

## 2026-12-13 — Lote 6 (ADR-065)

- Sesión derivada; rama `fase5/lote6-portal` desde `origin/main` `4e65308`, con el registro del PR #27 como primer commit.
- Seis pruebas de navegador, siete de fuente y dos de `ActionForm` fallaron contra el código anterior antes de corregir.
- Al convertir los formularios apareció que la casilla «Facturable al cliente» desmarcada se guardaba como facturable; corregido y probado.
- El dueño respondió las cuatro decisiones (COD-12, COD-17, COD-18, UI-08), relayadas por la sesión principal, y se implementaron. Una migración aditiva, solo en la base local; el PR queda en borrador.

## 2026-12-13 — Migración de ADR-065 en la nube

- El dueño la aprobó. Respaldo cifrado → verificación → restauración local de prueba → `db:deploy` → comprobación en solo lectura. Sin fusionar y sin desplegar código.

## 2026-12-13 — Fusión del PR #28 registrada

- El dueño pidió migrar y fusionar en la sesión principal; la migración ya estaba aplicada desde esta sesión y no se repitió. La sesión principal fusionó (`641ad3a`); 5 checks en verde y despliegue de Vercel completado. Registro en commit local, para que viaje con el próximo lote. No se empezó otro lote.

## 2026-12-13 — Lote 8 (ADR-067)

- Sesión derivada; rama `fase5/lote8-operacion` desde `origin/main` `ed92e49`, con el registro del PR #29 como primer commit.
- Pruebas que fallaron antes de corregir: 9 de carreras, 10 de la base, 6 de alertas, correo, archivos y token, unitarias de la clave y la auditoría, y las 2 de la CSP.
- Ensayo local: `backup:scheduled` verificado y base restaurada en una base descartable (76 tablas).
- El dueño respondió (relayado por la sesión principal): copia externa gratuita, correo y monitor gratuitos, firmas antiguas se conservan, y autorizó solo contar duplicados en la nube (lo hizo la sesión principal: 0). Se añadieron la copia externa, el aviso de respaldo atrasado, `health?scope=core` y la guía.
- Ensayo de copia externa contra el MinIO local: subir, bajar, restaurar la base (76 tablas) y 51 archivos.
- No se creó ninguna cuenta ni se programó o tocó nada en la nube desde esta sesión.

## 2026-12-13 — PR #30 fusionado y desplegado

- El primer commit del PR dejó `ci.yml` y `e2e.yml` ilegibles (nombre de paso sin comillas): la CI no corrió hasta `a61adad`.
- El dueño autorizó contar en la nube en solo lectura: `db:precheck` dio 0 en las 20 comprobaciones.
- El dueño pidió migrar y fusionar en la sesión principal, que respaldó, migró y fusionó (`9a15d67`). Esta sesión solo registró el resultado. No se empezó otro lote.

## 2026-12-13 — Lote 9: IA e integraciones (ADR-068)

- El dueño aprobó los lotes 9 y 10 (transmitido por la sesión principal).
- Copiloto con informe visible, IA externa con freno legal y topes, integraciones ocultas, ruta con caché y límite, código sin salida retirado.
- Al probar INT-04 se confirmó que una frase sospechosa en una incidencia anulaba el resumen entero; ya no, porque el texto libre no sale.

## 2026-12-13 — Lote 10: accesibilidad, errores y detalles (UI-10 a UI-16, COD-22, CR-05, CR-06, DB-10)

- Pruebas nuevas: `tests/e2e/accessibility.spec.ts` (axe en las pantallas principales), `tests/db/flow-details.db.test.ts`, ids, tildes y evidencia.
- DB-10 medido con 160 000 eventos en una base local aparte: un viaje suelto pasaba de 8 ms a 0,1 ms con índice por `trip_id`, y la lista de 500 viajes abiertos no cambiaba (594 y 599 ms). No se añaden índices.
- La E2E de GitHub detectó que la primera versión de CR-05 negaba (403) un POD con otra disposición de clave (`HIST6-001`); ahora solo se descarta el prefijo de la empresa.

## 2026-12-13 — PR #31 fusionado; conflictos del PR #32 resueltos

- El dueño aprobó fusionar #31 y #32; la sesión principal fusionó el #31 (`da8f33a`) y pidió poner al día el #32.
- Conflictos en los cuatro documentos (se conservan ambas entradas) y en `platform/plans/page.tsx` (columna condicional con «Sí»).

## 2026-12-23 — Ubicación en vivo del conductor (ADR-073)

- Sesión derivada; rama `feat/ubicacion-en-vivo` desde `6de6aa8`, en PR en borrador.
- Se reutilizó lo existente (módulos opcionales, permisos, cron, patrón de código opaco) y la parte de ubicación de ADR-057.
- Revisión independiente del diff: se corrigieron la pausa que no detenía a Traccar, el código del teléfono vivo tras cerrar sesión, el borrado incompleto al retirar, la pantalla que seguía leyendo tras un rechazo, la entrega fallida sin fin, las instrucciones de Traccar y el plazo real de borrado.
- `next start` en local necesita `APP_ENV=local`; sin él `appUrl` exige https.

---

## 2026-12-23 — Viajes activos paginados e ids manipulados (ADR-069)

- Sesión derivada; rama `claude/viajes-activos-paginados` desde `origin/main` `6de6aa8`, base local nueva `nci_viajes`.
- Paginación de viajes activos y tablero con totales reales; enlaces directos (`?viaje=`, `?creado=`) resueltos en el servidor.
- Los ids con forma inválida siguen el mismo camino que los inexistentes; 20 acciones que lanzaban o callaban ahora contestan en su formulario.
- Las pruebas nuevas se ejecutaron contra el código anterior y fallaron.

---

## 2026-12-25 — Matriz de permisos como única fuente (ADR-083)

- Sesión derivada; rama `claude/permisos-autz07-c23b28` desde `claude/arreglos-demo` (PR #56, ya fusionado y traído de `origin/main`), base local nueva `nci_permisos`.
- Primero, pruebas que anotan los roles de cada página, API, acción, cambio de estado, menú y tarjeta; después la unificación sin cambiar permisos, el ocultado de botones y, al final, los cambios aprobados por el dueño.
- Las pruebas anteriores que simulaban `requireTenantRole` pasan a simular `requireTenantPermission`.

---

## 2026-12-25 — PR #55 y #56 a Production (sesión principal)

- Con aprobación del dueño: respaldo de Neon verificado, migraciones `20261225200000` y `20261225210000` aplicadas, #55 (`0d30829`) y #56 (`b953e0d`) fusionados.
- Vercel en verde; `/login`, liveness y `health?scope=core` en 200; `billing:backfill` en modo lista, 0 marcas. Sin prueba con sesión en Production.
- Anotado desde la sesión de permisos a partir del informe de la sesión principal; esta no lo ejecutó ni tocó la nube.

---

## 2026-12-28 — Producto completo (ADR-086)

- El dueño pidió terminar todo para clientes reales y, sobre servicios externos, «ninguno por ahora».
- Cuatro sesiones de agentes, como máximo dos escribiendo a la vez, en copias separadas; una tarea pesada a la vez.
- Al juntar: conflictos en ajustes y contenedor (campo «Peso bruto» duplicado), y una prueba de permisos que había que
  actualizar. Al revisar: el reintento de correos ignoraba los interruptores; la recomendación sin candidato decía «Pendiente».

## 2026-12-29 — Plataforma completa (sesión principal y agentes)

- El dueño pidió terminar toda la programación antes de probar, con varios agentes y cuidando la capacidad del equipo.
- Seis agentes para las partes del plan y uno para las pantallas, en copias separadas, como máximo dos escribiendo a la vez, más dos revisiones de seguridad.
- La sesión principal pidió por error confirmar identidad al suspender o archivar una empresa, contra la decisión del 2026-12-24; se revirtió antes de publicar.
- Un recorrido arrancó por error contra otra aplicación local que ocupaba el puerto 3000; se cortó y se pasó a otro puerto.
- Bases locales temporales borradas. La nube no se tocó.

## 2026-12-29 — PR #67 en Production (sesión principal)

- El dueño aprobó respaldar, migrar y fusionar con la CI en verde.
- La comprobación previa de la rama falló en la nube sin modificar nada (buscaba columnas aún no creadas; en local siempre corría ya migrada). Se corrió la de `main`, se migró y se fusionó.
- La primera CI falló porque el trabajo de pruebas de base de datos no tenía antivirus; se añadió.
- Corregida la comprobación previa, con su prueba.
