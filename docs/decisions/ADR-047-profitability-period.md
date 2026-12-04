# ADR-047 — Rentabilidad por periodo (filtro por fechas)

Fecha: 2026-12-04 · Estado: **implementado en la rama `feat/fase4-rentabilidad-periodo`** (sin fusionar; sin migración) · Contexto: pendiente declarado en ADR-046 («el margen neto sale del historial completo; no hay filtro por fechas»).

## Problema
La pantalla Rentabilidad, su PDF y su CSV siempre sumaban todo el historial del tenant. Un propietario no podía ver «¿cómo me fue este mes?» ni comparar contra el mes anterior, y el margen neto de cada activo mezclaba años de viajes con años de mantenimiento.

## Decisiones
1. **Periodo por parámetros de URL** (`periodo`, `desde`, `hasta`), sin estado en servidor ni migración: el enlace se puede guardar, compartir y recargar. Valores: `todo` (por defecto), `mes`, `mes_anterior`, `30d`, `90d`, `anio` y `personalizado`.
2. **Días de Panamá** (UTC-5, sin horario de verano). Cada periodo es un intervalo semiabierto `[desde, hasta_exclusivo)` en instantes: el último día del rango se incluye completo y el primer instante del día siguiente se excluye.
3. **Qué fecha cuenta:** los viajes por su fecha programada (`Trip.scheduledAt`); el mantenimiento por la fecha en que se completó (`MaintenanceOrder.completedAt`), no la de creación. Una orden sin completar nunca cuenta, con o sin periodo.
4. **Rango personalizado estricto:** fechas `AAAA-MM-DD` reales (años 1900–2998), `desde ≤ hasta` y como máximo 3660 días. En la **pantalla** un valor inválido o desconocido no rompe la página: se muestra todo el historial con un aviso visible que explica qué corregir. En las **descargas** (PDF y CSV) no hay dónde avisar, así que un periodo inválido responde **400** con el motivo en vez de entregar en silencio todo el historial.
5. **Una sola regla para pantalla, PDF y CSV** (la pantalla avisa, las descargas rechazan). `resolvePeriod` (`src/lib/finance/period.ts`, pura y probada) se usa en los tres; los enlaces de descarga arrastran el periodo y el PDF imprime «Periodo: …». La auditoría del PDF registra el periodo.
6. **Seguridad sin cambios:** el tenant sale de la ruta y de la sesión; el periodo solo acota fechas, nunca el tenant. Siguen siendo solo propietario y administrador con el módulo `finance` encendido. Las consultas siguen acotadas por `tenantId`.
7. **Interfaz:** selector de periodo con enlaces (`SegmentedLinks`, accesible por teclado y con `aria-current`), formulario GET para el rango personalizado, y una línea «Mostrando: …» con el periodo resuelto y la regla de fechas. Sin desborde a 375 px.

## Alternativas descartadas
- *Guardar el periodo en la sesión o en la base de datos:* añade estado y migración sin beneficio; la URL ya es persistente.
- *Filtrar el mantenimiento por fecha de creación de la orden:* una orden abierta en noviembre y cerrada en diciembre restaría costo en el mes equivocado.
- *Filtrar por la fecha de creación de las líneas financieras:* se cargan con retraso; la fecha del servicio es lo que el propietario entiende como «el mes».
- *Zona horaria del navegador:* el mismo enlace daría totales distintos según quién lo abra.

## Pendiente / riesgos
- **Previo y no tocado:** las líneas financieras se leen con `take: 10000`; con más líneas en el periodo el margen sería parcial (ahora el orden es por fecha de creación descendente, de modo que lo recortado sería lo más antiguo). Conviene agregar en base de datos o avisar al llegar al tope.
- La moneda se ignora (la interfaz solo permite USD).
- El periodo es la fecha programada del viaje: un viaje reprogramado cambia de periodo.
- Los presets relativos (`mes`, `30d`…) se resuelven con el «hoy» del momento de cada petición: un PDF bajado pasada la medianoche de Panamá puede diferir de la pantalla vista un minuto antes. El PDF imprime las fechas reales; el rango personalizado arrastra fechas fijas.
- `Trip` no tiene índice `(tenantId, scheduledAt)`; a la escala actual no importa, conviene añadirlo si crece.
- Los totales del encabezado y las tablas por cliente/ruta/conductor siguen sin descontar mantenimiento (decisión de ADR-046).
- No se verificó con datos reales de una flota.

## Verificación (local, 2026-12-04)
Unitarias: `period.test.ts` (14: presets, límites de mes/año, bisiesto 2028 y 29 feb inexistente en 2027, rangos inválidos, tope de 3660 días en el borde exacto, año 2998, ida y vuelta de parámetros). BD real: `finance-period.db.test.ts` (4: bordes del día de Panamá con segundos antes/después de la medianoche, último día inclusivo, mantenimiento por `completedAt` y órdenes sin completar, aislamiento entre tenants; mutación `lt`→`lte` comprobada: falla 2 pruebas). E2E `FIN-PERIOD-001`: presets, enlaces que conservan el periodo, rango por formulario, valores inválidos con aviso, basura en la URL sin error, CSV y PDF respetan el periodo y responden 400 ante un periodo inválido, 375 px sin desborde, despachador sin acceso a pantalla/PDF/CSV. Detalle en `docs/VERIFICATION_LATEST.md`.

## Revisión independiente (2026-12-04)
Sin hallazgos críticos ni altos; sin fugas entre tenants ni evasión de autorización (revisó tenant en ambas consultas, entradas hostiles, bordes de fecha y consistencia pantalla/PDF/CSV). Corregido: **medio** — un periodo inválido en PDF/CSV entregaba todo el historial sin avisar (ahora 400); bajos — el ADR citaba pruebas de bisiesto que no existían (añadidas, junto con el borde de 3660 días), una aserción de aislamiento que no podía fallar (ahora compara ids de viajes entre tenants), `hasta=2999-12-31` daba un error engañoso (el año máximo es ahora 2998) y la etiqueta de un solo día repetía la fecha. Documentados sin cambio: presets relativos al instante de la descarga, falta de índice `(tenantId, scheduledAt)`, y que las pruebas 2–4 de BD dependen del estado de la 1.ª.
