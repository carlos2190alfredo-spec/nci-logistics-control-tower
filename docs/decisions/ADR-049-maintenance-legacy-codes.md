# ADR-049 — Órdenes de mantenimiento antiguas con código libre: la guarda las encuentra y se pueden corregir

Fecha: 2026-12-05 · Estado: **propuesto (rama `fase4/maintenance-legacy-codes`, sin migración)** · Contexto: pendiente declarado en ADR-048 («las órdenes antiguas con código fuera de la flota siguen sin bloquear»).

## Problema
ADR-048 evita que se creen órdenes con un código que no existe en la flota, pero las órdenes ya guardadas (y las creadas por scripts, importaciones o seeds) conservan texto libre. Dos sitios comparaban ese texto de forma **exacta** con `vehicle.code` / `equipment.code`:
1. La **guarda de asignación** (`assignTripResourcesAction`): una orden abierta bloqueante escrita «vh-1» o «VH-1 » no impedía asignar el vehículo `VH-1`.
2. El conjunto **`getBlockedAssets`** que deshabilita vehículos y equipos en la pantalla de viajes.

Una orden con un código que ni siquiera existe (o que es la placa) tampoco avisaba a nadie.

## Decisiones
1. **La guarda compara sin distinguir mayúsculas ni espacios** (`normalizeFleetCode`: recorta, colapsa espacios internos y pasa a mayúsculas). `findBlockingOrderCodes` lee las órdenes abiertas bloqueantes del tenant (pocas por empresa; `take: 5000`) y compara en memoria. El vehículo solo coincide con órdenes de tipo vehículo y el equipo con órdenes de tipo equipo. Siempre acotado por `tenantId` (sale de la ruta y la sesión).
2. **`getBlockedAssets` devuelve claves normalizadas** y la pantalla de viajes normaliza el código del vehículo/equipo al consultarlas, de modo que la opción deshabilitada y la guarda del servidor coinciden. La guarda del servidor sigue siendo la que manda; la lista de opciones es solo ayuda.
3. **Aviso «Órdenes con activo desconocido»** en `/maintenance`: lista las órdenes del tenant cuyo código no existe en la flota o solo coincide por placa (`isOrphanAssetCode`), con conteo y las 20 más recientes. Las que solo difieren en mayúsculas o espacios **no** son huérfanas (la guarda ya las encuentra).
4. **Corregir en sitio:** `fixMaintenanceOrderCodeAction` → `fixOrderCode` (mismos roles y permiso `tenant.maintenance.manage` que crear, módulo `maintenance` encendido). Busca la orden con `{ id, tenantId }`; **exige en el servidor que sea huérfana** (no se puede mover el historial o el bloqueo de una orden correcta a otro activo); resuelve el código nuevo con la misma regla que al crear (el tipo de activo no cambia); escribe con `updateMany` condicionado al código leído (dos correcciones concurrentes no se pisan); y audita `maintenance.fix_code` con el código anterior y el nuevo.
6. **Una sola normalización** (`normalizeFleetCode`) en la guarda, el set de bloqueados, el conteo de «equipos bloqueados», la rentabilidad por activo y «Servicios por vencer»; antes cada uno recortaba y pasaba a mayúsculas por su cuenta y un código con espacios dobles se reconocía en unos sitios y en otros no. La guarda lee las órdenes abiertas bloqueantes **sin tope** (un tope fallaría hacia «permitir»).
5. **Sin migración y sin reescribir datos solos:** nada se corrige automáticamente; el dueño decide el código correcto.

## Alternativas descartadas
- *Migración que normalice todos los códigos:* adivinaría códigos de órdenes con placas o códigos viejos; un error silencioso sobre datos de producción.
- *Clave foránea orden→activo:* sigue siendo el diseño correcto a largo plazo; exige migración y rellenar datos que no coinciden. Se difiere.
- *Filtrar con `mode: "insensitive"` en SQL:* no cubre espacios en los extremos y las órdenes abiertas por empresa son pocas.

## Pendiente / riesgos
- Si un vehículo o equipo se renombra o se elimina, sus órdenes quedan huérfanas y el aviso las mostrará (no hay clave foránea).
- Las órdenes por placa (vehículos) se consideran huérfanas aunque la placa exista: la guarda no las encuentra por código.
- `getOrphanOrders` revisa las 5000 órdenes más recientes: con más, el total del aviso sería menor al real.
- Si dos vehículos tienen códigos que solo difieren en mayúsculas (admitido por el modelo, aunque `fleet-actions` lo impide al crear), una orden los bloquea a los dos.
- No se verificó con datos reales de una flota.

## Revisión independiente (2026-12-05)
Sin hallazgos críticos ni altos; tenants y permisos bien acotados, y `trip-operations-card` es componente de servidor (no arrastra código de servidor). Medios corregidos: (1) la corrección no comprobaba en servidor que la orden fuera huérfana (ahora sí; prueba de BD, incluida una orden de otro tenant) ; (2) normalizaciones distintas en rentabilidad, servicios por vencer y conteo de bloqueados (unificada); (3) tope de 5000 en la guarda sin orden (eliminado). Bajos corregidos: carrera en la corrección (escritura condicionada al código leído) y revalidación de Finanzas. Documentados: códigos que solo difieren en mayúsculas, datalist que mezcla vehículos y equipos, pruebas de BD 4 y 5 dependientes del orden dentro del archivo. El revisor no ejecutó las pruebas.

## Verificación (local, 2026-12-05)
Unitarias: `asset-code.test.ts` (13: +3 de normalización y huérfanas). BD real: `maintenance-legacy-codes.db.test.ts` (11: 5 de la guarda y las huérfanas + la guarda encuentra otras mayúsculas/espacios, vehículo vs equipo, órdenes cerradas/canceladas/no bloqueantes, aislamiento entre tenants, huérfanas; y 6 de la corrección: canónico, no reasigna órdenes correctas, código inexistente o de otro tipo, otro tenant, carrera, conteo de bloqueados). Mutación comprobada: comparar el código sin normalizar rompe 3 pruebas. E2E `MAINT-ORPHAN-001/002`: el aviso lista solo la orden inexistente, un código inexistente se rechaza sin cambiar la orden, el código real corrige y audita, un despachador no ve la página. `service-due` y `maintenance-asset-code` pasan con selectores del formulario por `data-testid`. Detalle en `docs/VERIFICATION_LATEST.md`.
