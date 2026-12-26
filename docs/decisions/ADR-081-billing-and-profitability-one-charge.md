# ADR-081 — Facturación y rentabilidad calculan el mismo cobro (FIN-13)

- Estado: **propuesto** (en PR; sin migrar ni ejecutar nada en la nube)
- Fecha: 2026-12-25
- Alcance: FIN-13 de la auditoría. Aprobado por el dueño el 2026-12-25
- Sustituye a ADR-042/ADR-063 en una cosa: el monto de la marca ya no sale solo del tarifario
- **Migración: sí, una, aditiva** (`20261225200000_billing_line_from_rate_card`)

## Contexto

«Listos para facturar» usaba la tarifa (`RateCard`) y la congelaba en `TripBillingMark`; Rentabilidad usaba solo las
líneas de `TripFinancialEntry`. El mismo viaje podía valer una cosa en una pantalla y otra en la otra: viaje cerrado
sin líneas, recargos, líneas no facturables, impuesto, viajes sin cerrar y anulaciones.

## Decisiones

- **Una sola regla, `tripCharge(líneas, tarifa)`** (`src/lib/finance/billing.ts`, pura). Base = las líneas «Tarifa base»
  del viaje o, si no hay, la tarifa activa. A la base se suman los demás ingresos facturables. Sin impuesto. La usan el
  tablero, sus totales, el CSV, la marca y (la misma regla de ingreso) Rentabilidad, su PDF y su CSV.
- **Qué es ingreso:** línea vigente, de tipo ingreso, facturable y que no sea «Impuesto». El ITBMS no es ingreso. **Una
  línea marcada como no facturable tampoco**: deja de sumar en Ingresos (antes sumaba). Los costos cuentan siempre.
- **Cerrado = ingreso «por facturar».** Rentabilidad añade en memoria la tarifa a los viajes cerrados sin marca ni línea
  base, sin escribir nada, dentro del periodo y contando para el tope de líneas (ADR-050).
- **Cerrado sin base** (ni tarifa activa ni línea «Tarifa base»): sus recargos siguen en Ingresos, pero salen como
  «Sin tarifa» y no suman en «por facturar», igual que en Facturación.
- **Cancelado:** no se cobra; sus líneas de ingreso no cuentan y sus costos sí.
- **Sin cerrar:** Rentabilidad sigue mostrando las líneas ya registradas, sin la tarifa. Facturación no los lista.
- **Marcar** bloquea la fila del viaje (`FOR UPDATE`), crea la línea base si falta (`from_rate_card`) y congela el total.
  Rechaza un total de cero o mayor que 1,000,000.00.
- **Viaje facturado:** no se le agregan ni anulan ingresos facturables; registrar y anular bloquean la misma fila, así
  que no hay carrera con la marca. Costos, impuesto y líneas no facturables sí.
- **Recargo tardío:** anular la marca (anula la línea automática) y volver a marcar.
- **Sin tarifa pero con línea «Tarifa base»:** el viaje está listo para facturar por sus líneas.
- **Datos anteriores:** `pnpm billing:backfill` (solo lista por defecto). Marca sin ingresos → crea la línea; suma igual →
  nada; otra diferencia → se lista para revisarla una por una. No se impone ningún monto.

## Despliegue y reversión

Migrar **antes** de fusionar (`main` se despliega sola y el código nuevo lee `from_rate_card`). Pasos en
`docs/MERGE_PLAN_ADR081.md`. El código anterior ignora la columna.

Si se revierte el código, las líneas creadas al marcar se quedan: el código anterior las suma como cualquier ingreso y
al anular una marca no las anularía (habría que anularlas a mano en «Ver y anular líneas»).

## Límites

- Los totales de «Listos para facturar» leen las líneas de todos los viajes pendientes que tengan alguna.
- Rentabilidad lee las líneas y las tarifas pendientes en consultas separadas, sin instantánea: un cambio simultáneo
  puede no verse hasta recargar.
- La tarifa «por facturar» es la vigente: cambiar el tarifario cambia esa cifra hasta que se marca.
- Las marcas anteriores que no cuadran siguen mostrando cifras distintas hasta que alguien las revise. Una marca sin
  línea cuyo viaje no se haya corregido con el script aparece sin ingresos en Rentabilidad.
- Una marca anterior cuyos ingresos no eran «Tarifa base» cuadra hoy, pero si se anula, al volver a marcar la tarifa
  se suma a esas líneas: revisar el total antes de marcar.
- El ITBMS sigue siendo referencial y se calcula sobre todo el cobro, también sobre reembolsables.
