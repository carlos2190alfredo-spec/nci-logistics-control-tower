# ADR-039 — Navegación única y módulos opcionales por tenant (Fase 2, primer corte)

Fecha: 2026-12-03 · Estado: **cortes 1 y 2 implementados en la rama `feat/fase2-simplificar`** (corte 1 commiteado; sin fusionar ni desplegar) · Contexto: Fase 2 «simplificar» del plan de producto (ADR-038 cerró la Fase 1).

## Problema
El menú del tenant tenía cinco grupos (Operación, Mi negocio, Experiencias, Administración…) con 17 ítems visibles para todos, incluidos módulos que casi ninguna empresa pequeña usa el primer día (contenedores, hazmat, mantenimiento, cumplimiento, rentabilidad). `TenantFeature` existía pero solo se mostraba en Configuración: no apagaba nada.

## Decisiones
1. **Una sola navegación** con seis secciones: Hoy · Viajes · Clientes · Flota y conductores · Dinero · Configuración (`src/lib/ui/tenant-nav.tsx`). Se conservan todas las rutas y etiquetas (los E2E dependen de ellas); solo cambia la agrupación. Los grupos vacíos desaparecen.
2. **Módulos opcionales** (`src/lib/modules.ts`): `containers`, `hazmat`, `maintenance`, `compliance`, `finance`. Se guardan en `TenantFeature` con clave `module.<key>`; **sin migración de esquema**.
3. **Resolución:** fila presente → manda `enabled`; fila ausente → encendido (los tenants existentes conservan lo que usan, sin tocar datos); **tenants nuevos** nacen con las cinco filas en `enabled=false` (`newTenantModuleFeatureRows`, usado en `actions.ts` y `tenant-actions.ts`).
4. **Ocultar no es autorizar.** El menú filtra por módulo (contexto de cliente alimentado por el layout del servidor) y el servidor responde 404 a las páginas del módulo apagado (`requireModuleEnabled`), a sus PDF (`finance`, `compliance`) y a sus exportaciones CSV (`containers`, `hazmat`, `finance`). Los permisos por rol siguen siendo la barrera real.
5. **Encendido/apagado** por quien tiene `tenant.settings.edit` (propietario y administrador), desde Configuración → Módulos (`setTenantModuleAction`, con auditoría `module.enable|disable`). Apagar conserva los datos.
6. Sin dependencias ni integraciones nuevas. Sin cambios en `schema.prisma`.

## Corte 2 (2026-12-03, mismo día)
7. **Bloqueo duro de módulos apagados:** las server actions de contenedores, hazmat, mantenimiento, cumplimiento y rentabilidad llaman a `requireModuleEnabled` tras autorizar el rol (11 acciones). Un módulo apagado ya no se puede operar por URL, PDF, CSV ni acción.
8. **Resumen por módulos:** el Resumen solo consulta y pinta las tarjetas de cumplimiento, contenedores y hazmat si el módulo está encendido (menos consultas para un tenant que no los usa).
9. **Tablero de despacho por fases** (`src/lib/domain/dispatch-phase.ts`, `DispatchPhaseTabs`): 6 fases (Por asignar · Asignado · En ruta · En entrega · Por cerrar · Requiere atención) sobre los 21 estados del viaje; `/trips?fase=<clave>` filtra la lista; la clave se valida contra una lista cerrada (una fase inventada se ignora). Son enlaces: funciona sin JavaScript. **No toca la máquina de estados ni la base de datos.**
10. **Estados en 3 capas** (`tripStateLayers`): Cliente (`customerVisibleStatus`, portal) → Despacho (la fase) → Técnico (el `TripStatus` exacto, en la tarjeta del viaje). Cada perfil ve su capa; ninguna es nueva en la base.
11. **Perfiles visibles:** al invitar o crear usuarios se muestran Despachador, Conductor y Administrador (más texto de ayuda; el cliente entra desde su ficha en Clientes); Gerente de operaciones y de seguridad quedan en el grupo «Avanzado». Valores, etiquetas y validación del servidor sin cambios; el valor por defecto pasa a ser el de menor privilegio (Despachador).

12. **Resumen con fases y bandeja «Requiere su atención»** (`DispatchPhaseTabs` con conteos + `AttentionInbox`, `src/lib/domain/attention.ts`). Reglas puras y deterministas (sin IA), ordenadas por rango y limitadas a 10 (se muestran 5 y «+N más»): entrega fallida (crítico), viaje sin asignar que sale en ≤24 h (crítico ≤2 h o vencido), salida tardía >30 min, evidencia enviada pendiente de aprobar, solicitud pendiente >4 h, incidentes HIGH/CRITICAL abiertos. Solo lee datos que el servidor ya filtró por tenant. Las tarjetas de cumplimiento, contenedores y hazmat siguen condicionadas a su módulo.
13. **Móvil (375 px):** la rejilla del Resumen usa `grid-cols-1` con columnas `min-w-0` y las filas de actividad `min-w-0`, así el texto largo se trunca en vez de ensanchar la página (medido: `scrollWidth` 375 = viewport).

14. **Fase en la tarjeta del viaje:** la tarjeta operativa muestra «Fase: …» junto al estado técnico (tooltip con lo que ve el cliente y el `TripStatus` exacto). Completa las 3 capas.

15. **Tablero en columnas** (`/trips?vista=tablero`, `DispatchBoard`): una columna por fase con tarjetas compactas (referencia, cliente, ruta, estado, fecha). Cada tarjeta enlaza a la lista filtrada por su fase y anclada en la tarjeta operativa, así el tablero no duplica ninguna acción ni permiso. La vista se valida contra una lista cerrada (`parseTripsView`); cualquier otro valor cae en la lista. Sin base de datos nueva.

## Residual conocido
- Con streaming de Next, una página de módulo apagado responde HTTP 200 con el contenido de «Página no encontrada» (el estado ya se envió); las rutas API sí devuelven 404 real. El contenido es el mismo que el de una ruta inexistente.
- Los menús de `/admin` (`tenant-admin-nav`) y de plataforma no se tocaron. Las vistas que cruzan módulos más allá del Resumen (p. ej. semáforo de cumplimiento en tarjetas de viaje, bloqueos de mantenimiento en la asignación) siguen siendo consultivas aunque el módulo esté apagado.

## Pendiente de la Fase 2
Renombrar roles en la base (no se hará: se conservan los 6 roles técnicos).

## Verificación (2026-12-03)
`tsc` y `eslint` limpios; Vitest 1897 pasan (incluye 6 de `modules`, 4 nuevas de menú); `pnpm test:db` 66 pasan (4 nuevas de módulos con PostgreSQL real); `security:check` y `pnpm build` pasan. Navegador (dev local, cuenta demo de operaciones): menú con las seis secciones; con `hazmat` y `finance` apagados en la BD local el ítem desaparece, `/hazmat` y `/api/.../export/hazmat` dan 404 y `/export/containers` (encendido) 200. E2E selectivas (`panama-modules`, `runtime-auth-isolation`, `catalog-access`, `onboarding-journey`): 20 de 20 pasan tras instalar el Chromium de Playwright con autorización del dueño; la suite E2E completa no se corrió. Alternar los módulos desde la pantalla de Configuración (requiere propietario con MFA) no se probó en navegador: la acción se verificó por tipos y la lógica por pruebas.
