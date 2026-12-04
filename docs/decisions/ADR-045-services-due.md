# ADR-045 — «Servicios por vencer» (mantenimiento preventivo, primer corte)

Fecha: 2026-12-04 · Estado: **implementado en la rama `feat/fase4-servicios-por-vencer`** (sin fusionar; sin migración) · Contexto: pendiente de `docs/BACKLOG.md` («mantenimiento preventivo de flota por km/fecha; hoy hay bloqueo por orden abierta»). Las órdenes ya guardaban `nextServiceAt` y `nextServiceKm`, pero nada los usaba: nadie recibía aviso de un servicio próximo.

## Decisiones
1. **Regla pura y determinista** (`src/lib/fleet/service-due.ts`, `computeServicesDue`), sin IA, sin escritura y **sin migración**. Reutiliza los campos existentes.
2. **Qué marca el servicio pendiente:** la última orden `COMPLETADO` de cada activo (vehículo o equipo, separados aunque compartan código) que declaró «próximo servicio». Una orden completada más reciente con próximo servicio reemplaza a la anterior; una correctiva completada después **no** borra el preventivo pendiente.
3. **Ya planificado = no se avisa:** si existe una orden abierta (`PROGRAMADO`/`EN_PROGRESO`) de tipo preventivo o inspección creada **después** de la completada, el servicio ya está en marcha. Una correctiva abierta no lo cubre.
4. **Solo la fecha dispara el aviso.** Vencido si la fecha ya pasó; «por vencer» dentro de 30 días (`SERVICE_DUE_WINDOW_DAYS`). **El km no dispara nada**: no hay odómetro en vivo (solo el km anotado en cada orden), así que «próximo servicio (km)» y «último km anotado» se muestran como dato informativo. Un aviso por km exigiría capturar el odómetro de forma regular (decisión de producto pendiente, ver abajo).
5. **Fecha de calendario en hora de Panamá:** la fecha (`<input type="date">`, guardada a medianoche UTC) se compara por días contra «hoy» en UTC-5 (sin horario de verano): el día de la fecha cuenta como «vence hoy», no como vencido; y se muestra en UTC (`formatCalendarDate`) para no retroceder un día.
6. **Dónde se ve:** (a) tarjeta «Servicios por vencer» en `/maintenance`; (b) bandeja «Requiere atención hoy» del Resumen (tipo `service_due`, aviso «warning»: vencido rango 24, por vencer rango 45). El Resumen solo consulta y muestra el aviso si el módulo `maintenance` está encendido **y** el rol tiene `tenant.maintenance.view` (la fila enlaza a una página que otros roles no pueden abrir). Los permisos y el aislamiento por tenant no cambian: `getServicesDue(tenantId)` filtra siempre por el tenant ya autorizado.
7. **No bloquea la asignación** (eso lo siguen haciendo solo las órdenes abiertas con `blocksAsset`). Es un aviso, no una barrera.
8. Arreglo de paso: la página de mantenimiento ensanchaba el viewport en móvil (la tabla de órdenes empujaba la rejilla a 760 px); ahora los hijos de la rejilla llevan `min-w-0`.

## Alternativas descartadas
- *Tabla nueva de planes de mantenimiento por activo (frecuencia en km/días):* más potente, pero exige migración, pantallas de configuración y capturar odómetro; se pospone hasta que haya evidencia de uso.
- *Bloquear la asignación al vencer:* demasiado duro para una empresa pequeña; se deja como aviso.
- *Enviar correos de aviso:* comunicación saliente nueva; fuera de alcance.

## Pendiente / riesgos
- **Decisión del dueño (opcional):** ¿se quiere avisar por kilometraje? Requiere que el conductor u operaciones registren el odómetro de forma periódica (campo nuevo y migración). Hoy no se inventa un km que no existe.
- Un activo cuya orden completada no declaró «próximo servicio» no aparece: el aviso depende de que se capture ese dato al programar la orden.
- No se verificó con datos reales de una flota.

## Verificación (local, 2026-12-04)
Unitarias: `service-due.test.ts` (10) y regla de la bandeja (+1); `pnpm test`: 1982 pasan en 102 archivos. BD real: `service-due.db.test.ts` (3: vencidos/por vencer/lejanos/cubiertos, aislamiento entre tenants con el mismo código, tenant vacío); `pnpm test:db`: 94 pasan. E2E `MNT-DUE-001` (propietario ve la tarjeta y el aviso del Resumen con km informativo; el equipo lejano no aparece; 375 px sin desborde; un despachador no ve el aviso; programar la orden preventiva lo hace desaparecer). tsc, eslint, `security:check` pasan. Detalle en `docs/VERIFICATION_LATEST.md`.
