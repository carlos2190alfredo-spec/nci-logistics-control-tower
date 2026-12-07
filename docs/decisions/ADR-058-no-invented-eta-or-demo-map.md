# ADR-058 — Sin hora de llegada inventada ni mapa de demostración en empresas reales

Fecha: 2026-12-06 · Estado: **implementado en la rama `fase4/sin-datos-inventados`; sin fusionar** · Sin migración · Sin servicios nuevos ni costos. (ADR-057 es el borrador de rutas y ubicación en vivo, en otra rama.)

## Contexto
Dos pantallas mostraban datos inventados a empresas y clientes reales:
1. Todo viaje nacía con ETA = hora programada + 4 h (`DEFAULT_TRIP_ETA_OFFSET_MS`) y nada la actualizaba. Se veía en el centro de control, el portal y `/seguimiento/<token>`.
2. El centro de control y el portal dibujaban un mapa simulado («GPS Demo») con tres puntos fijos.

## Decisión
- **Un viaje nace sin ETA.** `createTripFromRequest` solo guarda la que le pasen.
- **Operaciones la escribe** en la tarjeta del viaje («Indicar hora de llegada», hora de Panamá); vacía la quita. Acción `setTripEtaAction`: mismos roles que la asignación (despachador, propietario, gerente de operaciones), viaje buscado por tenant de la sesión, rechaza horas pasadas o anteriores a la programada, solo en estados confirmados y sin llegar (`ETA_EDITABLE_TRIP_STATUSES`), escritura condicionada al estado y auditoría `trip.eta.update`.
- Sin ETA, el centro de control dice «ETA por indicar», el portal «Llegada por confirmar» y el seguimiento público no muestra el bloque (ya era así). Desde la llegada al destino, centro de control y portal no muestran ETA.
- **El mapa solo se dibuja si `tenant.isDemo`.** En empresas reales la tarjeta se llama «Seguimiento» y muestra origen → destino; el portal conserva el avance por hitos.

## Alternativas descartadas
- Calcular la ETA con un proveedor de rutas: es la fase posterior (ADR-057).
- Ocultar la ETA sin dar forma de escribirla: el cliente perdería un dato que operaciones sí puede saber.

## Viajes ya creados: el dueño aprobó limpiarlos; no hay ninguno que limpiar
**Consulta de solo lectura en la base de staging (compartida con Production), 2026-12-06:** solo existen dos empresas, `panatruck-demo` (11 viajes) y `translogistica-demo` (5), ambas demo; los 16 tienen ETA = programada + 4 h. Empresas reales: **0 filas afectadas**, así que no se ejecutó ningún cambio. Las ETA de las empresas demo son datos de demostración y se conservan. Si antes de fusionar se crea una empresa real con viajes, repetir el conteo y aplicar la sentencia.

Los viajes anteriores conservan la ETA automática. Hasta hoy no había pantalla para escribirla, así que en empresas reales «ETA = programada + 4 h» identifica la automática. El dueño lo aprobó («Sí, quitarla») para cuando se fusione. La sentencia, para ese caso, **después del despliegue**:

```sql
UPDATE trips t SET eta = NULL
FROM tenants n
WHERE n.id = t.tenant_id AND n.is_demo = false
  AND t.eta = t.scheduled_at + interval '4 hours'
  AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity = 'Trip' AND a.entity_id = t.id::text AND a.action = 'trip.eta.update');
```

La sentencia se probó en la base local dentro de una transacción revertida. No se ha ejecutado en staging (no hace falta hoy).

## Consecuencias y pendientes
- El indicador «Sin ETA» de la administración sube: ahora cuenta la realidad.
- Una ETA escrita no se actualiza sola si el viaje se atrasa.
- Los viajes nuevos siguen guardando los tres puntos de demostración en `routePoints`; ya no se muestran fuera de demo. Quitarlos corresponde a la fase de rutas.
- Una empresa creada con la casilla «demo» marcada seguirá viendo el mapa. Hoy en la nube solo hay empresas demo, así que el mapa seguirá visible allí.
