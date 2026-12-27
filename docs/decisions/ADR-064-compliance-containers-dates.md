# ADR-064 — Cumplimiento, contenedores y fechas: que lo vencido bloquee y que cada reloj cuente

- Estado: **aceptado** — PR #27 fusionado en `main` (`4e65308`, 2026-12-13) y desplegado; migración aplicada en la nube ese día
- Fecha: 2026-12-12
- Alcance: COD-02, COD-11, COD-13, COD-14, COD-15, DB-05, FIN-04 y FIN-05 de la auditoría (lote 5 del plan de arreglos)
- **Migración: sí, una, aditiva** (`20261212200000_container_free_days`, dos columnas opcionales)

## Contexto

Los documentos nacían «Pendiente», ninguna pantalla los verificaba y por eso no vencían nunca. Las fechas sin hora se
mostraban un día antes. Nada registraba la disponibilidad del contenedor, los dos relojes compartían los días libres y los
cargos no tenían monto. El horario semanal no se guardaba. El recomendador de conductores ignoraba turnos nocturnos y
ausencias parciales. Una orden peligrosa se podía aprobar recién recibida. Un viaje largo dejaba libre a su conductor a
las 6 horas.

## Decisiones

### Cumplimiento (COD-02, D5)

- «Pendiente» y «En revisión» **avisan y no bloquean** mientras no venzan; el aviso aparece al asignar.
- Un documento vencido marcado para bloquear **bloquea**, lo haya verificado alguien o no.
- El documento vale hasta el final de su día de vencimiento en Panamá.
- La pantalla permite Verificar, Rechazar, Suspender y «Reemplazado». «Reemplazado» levanta un bloqueo, así que exige otro
  documento de la misma entidad y tipo ya verificado y sin vencer.
- El cruce por código y placa en la asignación ya no distingue mayúsculas (igual que el semáforo): endurece.
- Verifican los mismos roles que antes: propietario, administrador y **Seguridad** (`SAFETY_MANAGER`).

### Fechas sin hora (COD-11)

Los campos de solo fecha se muestran y comparan como día de calendario (`eventDay`). La expiración de una excepción se
interpreta como hora de Panamá.

### Contenedores (FIN-04, FIN-05, D4)

- Demora: desde «disponible en terminal» hasta el gate-out. Detención: desde el gate-out hasta la devolución.
- Cada reloj con sus días libres; los contenedores anteriores usan `free_days` para ambos.
- Días de calendario de Panamá y **el día en que empieza cuenta como día 1** (`EVENT_DAY_COUNTS` en
  `src/lib/containers/free-time.ts`). **Por confirmar con la terminal y la naviera**: si no cuenta, es cambiar ese valor.
- Disponible, gate-out, devolución y días libres se registran y corrigen a mano, con antes y después en la auditoría.
- El cargo muestra su monto proyectado y «Cerrar cargo» guarda el real. No se enlaza con la facturación.

### Asignación, horario y recomendador (DB-05, COD-13, COD-14)

- Un recurso sigue ocupado si las salidas están a 6 h o menos (lo de siempre), si los tramos previstos
  (`scheduledAt` + duración) se solapan, o si el viaje está en la calle y el nuevo arranca en las próximas 6 h. Solo
  endurece.
- El horario semanal se guarda desde sus campos; un fin anterior al inicio es un turno nocturno.
- El recomendador usa la misma regla de solape, ignora el propio viaje, atiende turnos nocturnos y ausencias parciales y
  descarta a quien la asignación rechazaría (servicio no autorizado o documento bloqueante). Se quitó el criterio de tipo
  de vehículo, que comparaba el vehículo del viaje consigo mismo.

### Carga peligrosa (COD-15)

- Se aprueba solo desde «Elegibilidad calculada» y antes de despachar; no se pasa de «Aprobación operacional» sin firma.
- Al despachar se vuelve a calcular el cumplimiento.
- La orden se corrige antes del despacho; si estaba aprobada, la aprobación se retira.
- Un documento «Próximo a vencer» es válido. Hazmat **sigue exigiendo documentos verificados** (es más estricto que la
  asignación común).

## Puntos por confirmar con el dueño

1. La regla de conteo de días (día 1 = día del evento), con la terminal y la naviera.
2. Que verifiquen documentos propietario, administrador y Seguridad.
3. Que hazmat exija documentos verificados aunque la asignación común solo avise.

## Despliegue

1. **Antes de fusionar**, listar en la base de la nube (solo lectura, con permiso) los documentos sin verificar:
   `pnpm exec tsx scripts/list-pending-documents.ts`. Los que digan «BLOQUEA al desplegar» impedirán asignar.
2. Aplicar `20261212200000_container_free_days` en Supabase (respaldo, `db:deploy --status`, `db:deploy`), con aprobación
   del dueño. `main` se despliega solo y el código lee las columnas nuevas.
3. Fusionar. No hay tablas nuevas: `harden.sql` no cambia.

Revertir: el código anterior ignora las columnas nuevas.

## Límites

- Las excepciones de cumplimiento ya guardadas conservan la hora que se interpretó entonces.
- El horario y las ausencias informan al recomendador; la asignación no los exige.
- La duración prevista de un viaje es de 1 h salvo que se cargue otra; la separación de 6 h sigue siendo el piso.

## Adenda 2026-12-26 (FIN-05): el cargo cerrado pasa al viaje

Decisión del dueño: un botón, no un traspaso automático. En un cargo cerrado, el propietario o el administrador indica la referencia del viaje y si lo cobra al cliente (ingreso) o lo paga la empresa (costo). Se crea la línea financiera y el cargo pasa a `CONCILIADO`, así que no se repite; sin migración. Si el viaje ya está facturado, un ingreso se rechaza (ADR-081). Si se anula la línea, el cargo sigue conciliado y la corrección se registra en Finanzas.

## Adenda 2026-12-26 — el documento se registra contra una unidad que existe

Las guardas enlazan por código o placa y el alta aceptaba cualquier texto: un código mal escrito dejaba un documento
bloqueante que no bloqueaba nada. Ahora conductor, vehículo (código o placa) y equipo se comprueban contra la flota de
la empresa y se guarda el valor tal como está allí. Los demás tipos siguen libres. No se cambia a UUID: el código es
inmutable. Los documentos ya guardados no se tocan.
