# ADR-053 — Aviso de servicio por kilometraje

Fecha: 2026-12-05 · Estado: **implementado en la rama `fase4/service-due-km`** (migración aditiva aplicada SOLO en la base local; sin fusionar ni aplicar en staging) · Contexto: ADR-045 dejó el km como dato informativo porque no había odómetro vigente («decisión de producto pendiente»).

## Decisiones
1. **Odómetro por vehículo:** dos columnas nulas en `vehicles`: `odometer_km` (entero) y `odometer_at`. Migración aditiva `20261205140000_vehicle_odometer` (`ALTER TABLE ... ADD COLUMN`, sin relleno ni bloqueo largo). Nulo = sin lectura = el km no avisa. Solo vehículos: un remolque o chasis no tiene odómetro y sigue avisando solo por fecha.
2. **Regla (`computeServicesDue`, pura):** el servicio pendiente sigue marcándolo la última orden completada con «próximo servicio» (fecha y/o km); las reglas de «ya hecho» y «ya planificado» no cambian. Dispara el km cuando `nextServiceKm − odómetro ≤ 1 000 km` (`SERVICE_DUE_WINDOW_KM`, inclusivo); vencido si ya se pasó. Si hay fecha y km se avisa por el que dispare (`reason`: `date` | `km` | `both`) y el estado es el peor de los dos. Sin lectura, el km no inventa alarmas. Nunca se extrapola la lectura: se muestra su fecha.
3. **Cómo se captura la lectura (dos vías, ambas auditadas con `vehicle.odometer`):**
   - **Manual:** tarjeta «Odómetro de vehículos» en `/maintenance` (permiso `tenant.maintenance.manage`). El vehículo se resuelve contra la flota del tenant (código o placa). Un valor **menor** que la lectura guardada se rechaza salvo que se marque «Es una corrección» (un odómetro no retrocede; casi siempre es un error de digitación). La escritura va condicionada a la lectura vista, de modo que dos personas registrando a la vez no se pisan.
   - **Automática:** al **completar** una orden de un vehículo con «Odómetro (km)», esa lectura pasa a ser la del vehículo si es mayor que la guardada (nunca la baja), fechada con la creación de la orden (cuando se tomó), no con «hoy». La orden y la lectura cambian en una sola transacción, y la transición exige un estado de origen válido (no se «completa» una orden ya completada o cancelada; escritura condicionada al estado leído).
4. **Validación de km** (`src/lib/fleet/odometer.ts`, pura y con pruebas) (también en el formulario de órdenes, donde antes `Number()` aceptaba negativos o decimales que reventaban la columna entera): entero de 0 a 9 999 999, error junto al campo.
5. **Orden de urgencia:** vencidos primero; luego, solo con los criterios que dispararon el aviso (`reason`): fecha más cercana y después km que falta menos. Una fecha lejana de un servicio que avisa por km no lo adelanta ni lo atrasa.
5b. **Códigos que solo difieren en mayúsculas** (`vh-1` y `VH-1` pueden coexistir en la base): la lectura de odómetro se omite (sin aviso por km) en vez de atribuirse al vehículo equivocado; se leen todos los vehículos del tenant (tope 5 000) para detectar la colisión.
5c. **Presentación:** la fila de «Servicios por vencer» y la bandeja del Resumen muestran «Faltan 600 km», «Pasó 250 km del servicio» o combinan con la fecha («Venció hace 3 días · pasó 250 km del servicio»); orden de urgencia: vencidos primero, luego fecha y luego km.
6. **Aislamiento:** lecturas y consultas siempre filtradas por el `tenantId` de la sesión verificada; el código se compara normalizado; una lectura de otra empresa con el mismo código nunca cuenta (prueba de BD + mutación).

## Alternativas descartadas
- *Tabla de lecturas (historial de odómetro):* más potente (consumo, tendencia), pero más migración y pantallas; con la última lectura basta para avisar. Se reabre si se quiere proyectar «km/día».
- *Estimar el km actual a partir de viajes o GPS:* inventaría datos; el GPS es un módulo opcional y apagado.
- *Que el conductor reporte el odómetro:* es el siguiente paso natural (portal del conductor) pero toca otro rol y permisos; fuera de este corte.
- *Bloquear la asignación al pasarse de km:* sigue siendo aviso, no barrera (igual que ADR-045).

## Revisión independiente (2026-12-05)
Un revisor que no implementó el cambio no halló fallos altos (aislamiento, permisos, escritura condicionada del odómetro y validación correctos). Halló y se corrigió, cada uno con prueba de regresión: **M1** orden de urgencia con una fecha que no disparó (unitarias); **M2** colisión de códigos por mayúsculas atribuía la lectura al vehículo equivocado (BD); **B1** la lectura tomada de una orden se fechaba «hoy» (E2E: `odometerAt` = creación de la orden); **B2** una orden ya completada podía «completarse» otra vez, reescribiendo `completedAt` y la lectura (E2E con pestaña vieja; mutación del guard hace fallar la prueba); **B3** orden y lectura sin transacción; y la validación de km sin pruebas (movida a `odometer.ts`, 3 pruebas). No cambiado: el tope de 5 000 vehículos por tenant no avisa si se supera (muy por encima de cualquier plan actual), la prueba de que un despachador no puede registrar solo comprueba que no ve el formulario (la acción exige además `tenant.maintenance.manage` en servidor), y la carrera del registro manual (`written.count === 0`) no tiene prueba automática.

## Pendiente / riesgos
- **La utilidad depende de que alguien registre el odómetro**; sin lecturas el aviso por km no aparece (tarjeta lo explica). Una lectura vieja da un aviso tardío (se muestra su fecha, no se alerta por antigüedad).
- Aplicar la migración en staging (compartida con Production) requiere OK del dueño y el runbook: respaldo cifrado verificado → `pnpm db:deploy` → comprobar RLS y privilegios → fusionar.
- El umbral de 1 000 km es una constante (no configurable por empresa).
- No se verificó con datos reales de una flota.

## Verificación (local, 2026-12-05)
Unitarias: `service-due.test.ts` +14 (límites inclusivos, equipo sin odómetro, fecha+km, ancla, cerrado por planificada/hecha, orden) y `odometer.test.ts` (3). BD real: `service-due-km.db.test.ts` (7; mutación: quitar el filtro de tenant de `getOdometerReadings` hace fallar la prueba de aislamiento); `pnpm test:db`: 135 pasan en 18 archivos; `pnpm test`: 2040 pasan en 106 archivos. E2E: `service-due-km.spec.ts` (SVC-KM-001/002/003; mutación: permitir bajar la lectura sin corrección rompe SVC-KM-001) y 19/19 con los E2E de mantenimiento, servicios por vencer, panama-modules y rentabilidad. tsc y eslint sin errores.
