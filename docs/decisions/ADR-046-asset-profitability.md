# ADR-046 — Rentabilidad por activo: conductor por id, remolque/chasis y mantenimiento descontado

Fecha: 2026-12-04 · Estado: **implementado en la rama `feat/fase4-rentabilidad-equipo-conductor`** (sin fusionar; sin migración) · Contexto: pendiente de `docs/BACKLOG.md` («rentabilidad por equipo/conductor»). Al revisarlo se vio que la pantalla Rentabilidad ya tenía «Por conductor» y «Por equipo», pero con tres huecos reales.

## Problema
1. **Conductor agrupado por nombre:** dos conductores con el mismo nombre se fusionaban en una fila y el margen de uno se atribuía al otro.
2. **«Por equipo» era en realidad por vehículo:** el remolque, chasis o tanque (`Equipment`) no tenía ninguna fila.
3. **El costo de mantenimiento no entraba:** el margen de un vehículo ignoraba lo gastado en repararlo, así que un camión que deja ganancia en viajes pero cuesta más en taller se veía rentable.

## Decisiones
1. **Conductor por id** (no por nombre). Si dos filas comparten nombre se añade el código: «Juan Pérez (DRV-02)».
2. **Nueva tabla «Por remolque o chasis»** (`Equipment`), a partir de `Trip.equipmentId`. Los viajes sin remolque no forman fila (la mayoría no lleva); la fila «Sin vehículo» de vehículos se conserva.
3. **Margen neto = margen de los viajes − mantenimiento completado.** Solo cuentan órdenes `COMPLETADO` con costo; una orden programada, en progreso, cancelada o sin costo no resta. Se empareja con el activo por tipo (`VEHICULO`/`EQUIPO`) y por código sin distinguir mayúsculas ni espacios en los extremos. Ambos importes son el acumulado de todo el historial, de modo que el neto compara lo mismo con lo mismo.
4. **Regla pura y determinista** (`src/lib/finance/asset-profitability.ts`), sin IA ni escritura y **sin migración**. La suma de mantenimiento se hace en la base de datos (`groupBy` por activo), siempre acotada por `tenantId`, y por tanto **no se trunca** con muchas órdenes.
5. **Costo sin activo.** El código de una orden de mantenimiento es texto libre (puede traer la placa o un código viejo). Si hay costo de un código que no existe en la flota, aparece como fila aparte marcada «Código sin activo en la flota» (y «(sin activo)» en el PDF); no se oculta ni se suma a otro activo.
6. **Un activo con mantenimiento y sin viajes** (flota que solo cuesta) también aparece, con margen neto negativo.
7. **Qué NO cambia:** los totales del encabezado y las tablas por cliente, ruta y conductor **no** descuentan mantenimiento (siguen siendo margen de viajes). La tarjeta lo dice. Por eso la suma de netos de vehículos no coincide con el total de arriba, a propósito.
8. **Permisos y módulo sin cambios:** solo propietario y administrador, módulo `finance` encendido. El PDF añade las dos tablas de activos (hasta 15 filas); el CSV sigue siendo por viaje.
9. **Formato:** los importes negativos se muestran `-$250.00` (antes `$-250.00`), en pantalla y en el PDF.
10. **Arreglo de paso:** la página de Rentabilidad ensanchaba el viewport en móvil (676 px); el contenedor y la rejilla llevan ahora `min-w-0`. Las tablas de activos ocupan el ancho completo para que «Margen neto» no quede fuera de la vista.

## Alternativas descartadas
- *Imputar el mantenimiento por periodo (mes) o por viaje:* exige decisiones de producto sobre qué periodo comparar; el acumulado histórico es honesto y simple.
- *Validar el código de la orden de mantenimiento contra la flota al crearla:* mejoraría la calidad del dato, pero cambia el formulario y las órdenes ya guardadas; se deja el aviso visual y queda como mejora posible.
- *Descontar el mantenimiento en los totales:* mezclaría dos fuentes con alcance distinto (viajes con líneas financieras frente a toda la flota).

## Pendiente / riesgos
- **Previo y no tocado:** las líneas financieras se leen con `take: 10000` sin orden; con más de 10 000 líneas el margen sería parcial. El mantenimiento ya no se trunca, así que en ese caso el neto quedaría subestimado. Conviene agregar en base de datos o avisar al llegar al tope.
- La moneda se ignora tanto en las líneas financieras como en el mantenimiento (la interfaz no permite elegir otra que USD).
- El margen neto sale del historial completo; no hay filtro por fechas.
- No se verificó con datos reales de una flota.

## Verificación (local, 2026-12-04)
Unitarias: `asset-profitability.test.ts` (11); BD real: `asset-profitability.db.test.ts` (5: homónimos, mantenimiento por tipo/tenant/código, costo puro y código inexistente, 250 órdenes sin truncar, aislamiento entre tenants; mutación comprobada: agrupar por nombre rompe la prueba de conductores); E2E `FIN-ASSET-001` (propietario ve margen neto de vehículo y remolque, fila sin activo marcada con negativo, 375 px sin desborde, PDF válido, despachador sin acceso ni al PDF). Detalle en `docs/VERIFICATION_LATEST.md`.

## Revisión independiente (2026-12-04)
Sin hallazgos altos. Medios corregidos: el mantenimiento se leía con tope de filas (ahora `groupBy` sin truncar) y el código libre de la orden podía dejar el costo sin atribuir (ahora se marca). Bajos corregidos: doble conteo si dos grupos compartían código normalizado, PDF que ocultaba los peores activos (límite 8 → 15), aclaración de que los totales no descuentan mantenimiento, formato de negativos y pruebas débiles del E2E.
