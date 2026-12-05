# ADR-050 — Rentabilidad: lectura por páginas y aviso cuando las cifras serían parciales

Fecha: 2026-12-05 · Estado: **propuesto (rama `fase4/finance-line-cap`, sin migración)** · Contexto: riesgo declarado en ADR-046/047 («las líneas financieras se leen con `take: 10000`; con más, el margen es parcial sin avisar»).

## Problema
`getTenantProfitability` leía como máximo 10 000 líneas financieras ordenadas por fecha de creación. Una empresa con más líneas en el periodo veía márgenes, rankings y PDF/CSV **parciales presentados como completos**, y un viaje podía perder solo algunas de sus líneas (por lo que su margen era falso).

## Decisiones
1. **Lectura por páginas** de 5 000 líneas con paginación por llave («`id` mayor que el último», orden por `id`): no depende de que la fila anterior siga existiendo, a diferencia de un cursor. Siempre acotada por `tenantId` en cada página.
2. **Tope de 50 000 líneas** (`MAX_PROFITABILITY_LINES`) para la pantalla. Se pide una línea de más para saber si hubo recorte sin adivinar: justo en el tope no hay recorte; una más sí. El resultado trae `truncated`.
3. **Pantalla:** con `truncated`, aviso visible («las cifras son parciales y no deben usarse para decidir; acote el periodo»).
4. **Descargas (PDF y CSV):** nunca entregan cifras parciales: responden **422** con el motivo, igual que ADR-047 rechaza un periodo inválido. Tienen un tope menor (`MAX_DOWNLOAD_LINES` = 20 000) porque se arman enteras en memoria y el PDF no se midió con volúmenes grandes.
5. **Desempate estable:** al leer por `id` el orden de lectura ya no es por fecha; los viajes (y las filas por cliente, ruta, conductor, vehículo y equipo) con el mismo margen se ordenan por referencia o etiqueta, de modo que pantalla, PDF y CSV coinciden.
6. **Opciones inyectables** (`maxLines`, `pageSize`) solo para pruebas y descargas; se corrigen a mínimo 1.
7. Sin migración. **El índice `(tenantId, scheduledAt)` en `Trip` sigue pendiente**: es una migración sobre la base compartida de staging/Production y requiere aprobación del dueño aparte (orden: respaldo cifrado verificado → `db:deploy` antes de fusionar → verificar RLS).

## Alternativas descartadas
- *Agregar en SQL (`groupBy`) en lugar de leer líneas:* es la solución definitiva para volúmenes grandes (sin tope), pero reescribe todo el cálculo (reglas de facturable, categorías, agrupaciones) y su verificación; se difiere. Este ADR hace que el fallo deje de ser silencioso.
- *Subir el tope sin avisar:* solo mueve el problema.
- *Cursor de Prisma:* si la fila ancla se borra durante la lectura devuelve vacío y se confundiría con el final; la llave por `id` no tiene ese fallo.

## Pendiente / riesgos
- **Medido en local:** 30 000 líneas se leen y agregan en ~2,6 s y ~90 MB de memoria (BD local). A 50 000 serían ~4–5 s; en Vercel no se midió ni se fijó `maxDuration`. El PDF no se midió con volúmenes grandes.
- Sin instantánea entre páginas: líneas insertadas durante la lectura pueden quedar fuera de esa consulta.
- Con recorte, el último viaje leído puede tener solo parte de sus líneas (por eso se avisa o se rechaza).
- No se probó en E2E el aviso ni el 422 (exige más de 20 000/50 000 líneas); se cubre en BD con topes pequeños.

## Revisión independiente (2026-12-05)
Sin hallazgos críticos ni altos; bordes del tope trazados a mano y correctos, tenant en cada página, y los tres consumidores (pantalla, PDF, CSV) tratan `truncated`. Medios corregidos: cursor que fallaba en silencio si la fila desaparecía (ahora paginación por llave) y tope de descargas (menor, 20 000). Bajos corregidos: opciones ≤ 0, desempate de márgenes iguales y una prueba que ahora cuenta líneas exactas (ingresos/100 + costos/30 = tope). El revisor no ejecutó las pruebas.

## Verificación (local, 2026-12-05)
BD real: `finance-lines-cap.db.test.ts` (7: tope por defecto, páginas de 1 a 1000 dan las mismas cifras, justo en el tope y una más, recorte con conteo exacto de líneas, opciones absurdas, orden estable, aislamiento entre tenants). Mutación comprobada: `>`→`>=` en el borde rompe 2 pruebas. E2E `finance-period` y `asset-profitability` siguen pasando (0 reintentos). Detalle en `docs/VERIFICATION_LATEST.md`.
