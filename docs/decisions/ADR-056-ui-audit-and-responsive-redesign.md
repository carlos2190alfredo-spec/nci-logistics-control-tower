# ADR-056 — Auditoría de interfaz y rediseño responsive (navegación móvil, tablas, búsqueda)

Fecha: 2026-12-06 · Estado: **implementado en la rama `fase4/ui-premium` (sobre `main` con ADR-055 fusionado); sin fusionar: fusionar redespliega Production y lo decide el dueño** · Sin migración · Sin servicios nuevos ni costos.

## Contexto
El dueño pidió revisar la composición de la plataforma y mejorarla: mejor organización, más fácil de entender, diseño moderno y premium, adaptación a cualquier dispositivo y buena experiencia de uso, «todo funcionando a la perfección». Se auditó con una herramienta repetible (`scripts/ui-audit.ts`): entra con las cuentas demo locales, recorre las pantallas principales de cada perfil en **375, 768, 1440 y 1920 px** y mide por página desborde horizontal, objetivos táctiles, controles sin nombre, `h1`, errores de consola y tiempo de carga, además de guardar capturas.

Alcance de la auditoría: propietario/operaciones (23 rutas × 4 anchos), despachador, conductor y cliente del portal. **No se auditó con sesión el perfil de plataforma** (su cuenta demo tiene MFA y no se puede entrar desde un script): solo por lectura de código.

## Dirección visual (decisión del dueño, 2026-12-06)
Las tres direcciones ya se habían propuesto el 2026-11-13 (`docs/design/CREATIVE_DIRECTION.md`: A Torre de control, **B Manifiesto del istmo — elegida**, C Radar nocturno). La auditoría confirmó que B es coherente y premium (papel cálido, azul marino, naranja señal, Geist + display expresiva); lo que fallaba era el responsive y detalles de uso, no la identidad. El dueño eligió **«Refinar la actual»**: no cambian colores, tipografía ni logotipo; modo oscuro y nueva identidad quedan descartados por ahora.

En estructura marcó las tres funciones nuevas (barra inferior móvil, tablas como tarjetas, búsqueda global) y, a la vez, «Solo lo ya hecho». Como la última contradice a las otras, se construyeron las tres (el PR no se fusiona sin su OK, así que cualquiera se puede retirar).

## Hallazgos (antes) y decisiones
| # | Hallazgo (evidencia) | Prioridad | Decisión |
|---|---|---|---|
| H1 | **Desborde horizontal a 375 px en 7 pantallas** (hasta 528 px: conductores, cumplimiento, contenedores, hazmat, historial, tablero, portal; a 768 px: tablero 151, conductores 143, contenedores 29). Causa raíz: un `grid` de Tailwind sin columnas explícitas usa una pista `auto` que crece hasta el ancho mínimo de su contenido (una tabla de 560 px dentro de una tarjeta). 100 cuadrículas del repositorio tenían ese patrón | P0 | Regla global en la capa `components`: `.grid { grid-template-columns: minmax(0, 1fr) }`. Cualquier `grid-cols-*` (también los responsivos) la reemplaza |
| H2 | **Los botones ignoraban `text-sm` y `font-semibold`**: `font: inherit` sin capa ganaba a las utilidades de Tailwind y todo botón se veía a 16 px y peso 400 en vez de 14 px/600 | P0 | `button { font: inherit }` pasa a `@layer base`. Los campos de texto conservan 16 px a propósito (por debajo, iOS Safari hace zoom al enfocar) |
| H3 | Objetivos táctiles de 20–34 px: «Ver todas →», selector Lista/Tablero, `summary` de formularios, «Completar», «Descargar POD/plantilla», botones `sm` (32 px) | P0 | Mínimo 40 px: clases explícitas y regla `@media (pointer: coarse)` para controles `inline-flex` y `summary` |
| H4 | El campo «Fecha requerida» del portal se superponía a «Prioridad» a 1440 px (ancho intrínseco del `datetime-local`) | P0 | `min-width: 0` en `date`/`datetime-local`/`time` |
| H5 | Menú móvil sin trampa de foco ni retorno de foco; «Seguridad» sin nombre accesible bajo `sm`; cabecera del conductor truncaba el título («Pan…») | P0 | Foco atrapado y devuelto a quien abrió el menú; `aria-label`; título del conductor en dos líneas; botones de 44 px |
| H6 | Móvil: la barra superior no decía dónde estaba el usuario y la navegación era solo el botón de hamburguesa | P1 | **Barra inferior** (Hoy · Viajes · Clientes · Flota · Más) para el menú operativo; la barra superior muestra el nombre de la empresa |
| H7 | Tablas: en teléfono eran scroll horizontal dentro de la tarjeta | P1 | `DataTable` se apila como tarjetas por debajo de 640 px, con la etiqueta de cada columna (mejora progresiva: sin JavaScript sigue el scroll). `stack={false}` lo desactiva |
| H8 | Sin forma rápida de llegar a un viaje, cliente, vehículo o conductor | P1 | **Búsqueda global** Ctrl/Cmd+K y botón «Buscar»: pantallas del menú (en el navegador) y registros del tenant (`GET /api/t/<slug>/search`) |
| H9 | Dos menús laterales (operativo y «Administración») sin salida clara entre ellos; mismo icono para Flota y Conductores; «PWA conductor» es jerga | P1 | «Volver al centro de control» al inicio del menú de administración; icono propio para Conductores; «App del conductor» |
| H10 | `/trips` tardaba 7–13 s en el servidor de desarrollo con 34 viajes activos. Medido después con `next build` + `next start`: **0,43–0,49 s**, de modo que la lentitud es del modo desarrollo. Lo que sí pesa es el HTML: **1,55 MB** para 34 viajes (~46 KB por tarjeta, por los datos que se pasan a cada componente de cliente); el tablero pesa 182 KB | P2 | Sin cambio. Reducir lo que se serializa a cada tarjeta y paginar queda en el plan |
| H11 | Prisma `contains` no escapa `%` ni `_`: buscar «%%» devuelve todo. Afecta a las listas con `?q=` (clientes, flota, conductores). Sin fuga entre tenants | P2 | Corregido solo en la búsqueda global (`escapeLikePattern`). Las listas quedan en el backlog |

## Búsqueda global: reglas de seguridad
- El tenant sale de la ruta, la sesión y la membresía verificada (`requireTenantPermission("tenant.view")`); el navegador solo manda el texto (2–60 caracteres, colapsa espacios).
- Cada categoría solo se consulta si el rol tiene el permiso que ya protege su pantalla: viajes `tenant.view`; clientes, vehículos y equipos `tenant.catalogs.view`; conductores `tenant.drivers.manage` (el despachador no ve conductores, igual que en el menú). El conductor y el cliente del portal no tienen acceso a la ruta.
- Todas las consultas llevan `tenantId` en el `where`, máximo 5 por categoría, límite de 60 peticiones por minuto por usuario, `Cache-Control: private, no-store`. Pruebas contra PostgreSQL real (`tests/db/global-search.db.test.ts`): sin datos del otro tenant, permisos por rol, comodines escapados.
- La búsqueda de registros solo aparece en el menú operativo del tenant; en administración, portal y plataforma solo busca pantallas.

## Addendum (2026-12-06): aviso PWA y objetivo táctil de 44 px
Recorrido móvil en Production: el aviso «Instalar aplicación» (fijo abajo, `z-50`) cubría la barra inferior (`z-30`). Decisión: la barra se marca con `data-bottom-nav` y el aviso (`.floating-notice`) se apoya sobre ella por debajo de `lg` (`bottom: 3.75rem + safe-area`); sin barra (conductor, acceso) o desde `lg` conserva su posición. Los botones del aviso pasan a 44 px y el mínimo táctil con `pointer: coarse` sube de 40 a 44 px (WCAG 2.5.5 AAA / HIG). Efecto: controles `inline-flex` algo más altos en teléfonos y tabletas; el puntero fino no cambia.

## Plan priorizado (lo no hecho)
1. **P1 — Unificar el menú de administración con el operativo** (Usuarios, Invitaciones, Seguridad, Integraciones, Copiloto IA… dentro de «Configuración» o un grupo propio para propietario/administrador) y eliminar la «Actividad» duplicada. Cambia la estructura del menú de ADR-039: decisión del dueño.
2. **P2 — Peso de `/trips`** (H10): reducir lo que se serializa a la tarjeta de cada viaje y paginar si la flota crece (en producción local responde en ~0,45 s, pero con 1,55 MB de HTML).
3. **P2 — Escapar comodines en las listas** con `?q=` (H11).
4. **P2 — Auditar con sesión el perfil de plataforma** y la landing/login con la herramienta (requiere una cuenta sin MFA o un código TOTP).
5. **P3 — Barra inferior y búsqueda para el portal del cliente y plataforma**; estados vacíos y de carga con ilustración; modo oscuro (descartado por el dueño por ahora).

## Verificación
Ver `VERIFICATION_LATEST.md` (2026-12-06, rediseño responsive).
