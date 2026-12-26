# ADR-084: las funciones se aplican según el plan (AUTZ-06)

Fecha: 2026-12-26. Estado: aceptada (en PR). Migración solo de datos. Sin variables y sin costos.

## Contexto

Solo se aplicaban los topes de vehículos y clientes. El resto de cada plan se copiaba a la empresa al crearla
(`TenantFeature`) y nadie lo consultaba; cambiar de plan no cambiaba nada y los módulos opcionales no dependían del
plan. El dueño decidió aplicarlo el 2026-12-25.

## Decisión del dueño

| | Starter | Professional, Enterprise y Demo |
|---|---|---|
| Portal, app del conductor, avisos | Sí | Sí |
| Reportes PDF | No | Sí |
| Rentabilidad y facturación, contenedores, carga peligrosa, seguimiento y ubicación | No | Sí |

- Las integraciones quedan como estaban y los límites son los de siempre.
- Las empresas que ya existen y las de demostración conservan todo.
- Al llegar al límite se bloquean usuarios y conductores nuevos; los documentos solo avisan.
- Se retira «marca propia». Una prueba vencida no corta nada nuevo.
- El comprobante de entrega nunca se bloquea; la contraseña, la verificación y las invitaciones tampoco.

## Cómo se aplica

1. **Un solo sitio:** `src/lib/server/plan-features.ts`. Lee el plan **actual**, no las copias: un cambio de plan vale
   en la siguiente petición. Portal, app, avisos y reportes salen de las columnas de `tenant_plans`; rentabilidad,
   contenedores, carga peligrosa y seguimiento, que no tienen columna, de una tabla en ese archivo.
2. **Permiso y plan van aparte** (ADR-083): el permiso dice quién; el plan, qué se contrató.
3. **Excepciones:** `isDemo`, o una fila `TenantFeature` `grant.<función>` (también `grant.users` y `grant.drivers`
   para los topes). Vehículos y clientes se siguen aplicando a todos.
4. **Servidor:** portal, app del conductor, avisos, reportes PDF, módulos (`resolveAvailableModules` quita los que el
   plan no incluye) y topes de usuarios y conductores, incluida la cola sin señal de la oficina.
5. **Pantallas:** el menú muestra lo no incluido con un candado y la página dice «no incluido en su plan», sin
   redirigir. Configuración y la plataforma muestran lo que incluye el plan.
6. **Datos:** `20261226000000_plan_features` apaga los reportes en Starter (`upsertTenantPlans` no toca planes
   existentes) y concede todo a las empresas que ya existen.

## Decisiones de implementación

- **«Usado»** en usuarios y conductores cuenta solo los activos, como en vehículos y clientes. Reactivar vuelve a
  comprobar el tope.
- Una **invitación pendiente reserva su cupo** de usuario. Aceptar una invitación ya enviada nunca se bloquea.
- **Sin app del conductor**, su pantalla no muestra viajes pero mantiene la cola del teléfono; las rutas de envío y
  adjuntos no se bloquean.
- **Sin portal**, no se crean solicitudes ni usuarios de cliente; los documentos ya emitidos se siguen descargando.
- Los **enlaces de navegación** necesitan la app del conductor; no cuentan como seguimiento.
- Las **concesiones no se quitan al cambiar de plan**: la plataforma lo avisa en la ficha de la empresa. Quitarlas es
  borrar sus filas `grant.*`.
- La columna `branding_enabled` queda sin uso (la migración es solo de datos).

## Consecuencias

- Una empresa nueva en Starter ya no ve lo que su plan no incluye; antes lo veía todo.
- La migración debe aplicarse **antes o junto con** el código: sin las concesiones, una empresa actual en Starter
  perdería funciones. La nube no se tocó.
- Ningún plan excluye hoy portal, app del conductor ni avisos: esos bloqueos solo actúan si se apaga la columna.
- Una prueba que necesite seguimiento o ubicación debe crear su empresa con un plan que los incluya.
