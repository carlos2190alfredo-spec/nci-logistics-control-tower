# Plan de fusión de ADR-081 (un solo cobro para facturación y rentabilidad) sobre Neon

**Nada de esto se ha ejecutado en la nube.** Cada paso contra Neon o Vercel necesita la aprobación del dueño.
Production despliega `main` sola: por eso se **migra antes de fusionar**.

> Con el código nuevo y sin la columna fallan Rentabilidad, «Líneas», marcar y anular facturas.

| Migración | Cambio | Con el código anterior |
|---|---|---|
| `20261225200000_billing_line_from_rate_card` | Columna `trip_financial_entries.from_rate_card` (`boolean`, `false` por defecto) | La ignora |

No cambia ni borra datos, ni permisos, ni RLS.

## Pasos

En el equipo con el respaldo instalado (`~/nci-lct-respaldo`) y Docker abierto. Los pasos 0 a 5 son los de
`docs/MERGE_PLAN_ADR076.md`, con la rama de este PR:

1. Respaldo: `bash ~/nci-lct-respaldo/scripts/neon/respaldo.sh`.
2. En una terminal nueva: `set -a; . ~/nci-lct-respaldo/.env.backup; set +a` (usuario `nci_app`, host sin `-pooler`).
3. `CONFIRM_DB_HOST=<host> pnpm db:deploy --status` → una sola pendiente, la de la tabla.
4. `CONFIRM_DB_HOST=<host> pnpm db:deploy` → aplicada y `Tablas sin RLS: 0`.
5. Fusionar con CI en verde.

## Datos anteriores (después de fusionar)

Primero solo mirar; no escribe nada:

```bash
pnpm billing:backfill
```

La salida dice cuántas marcas cuadran, cuántas no tienen ingresos (se crearía su línea) y cuáles hay que revisar. Con esa
lista delante y la aprobación del dueño:

```bash
pnpm billing:backfill --apply --confirm-host=<host>
```

Las que salgan como «revisar» se resuelven en la app, una por una:

1. Anotar el monto marcado y el número de factura (al volver a marcar hay que escribirlo otra vez).
2. En «Tarifas y facturación», anular la marca.
3. En Rentabilidad, dejar las líneas como se cobró de verdad. **Registrar una línea «Tarifa base» con el precio de
   entonces**: sin ella se usa la tarifa de hoy, que puede haber cambiado.
4. Volver a marcar, comprobando antes el total en «Listos para facturar».

## Revisar la app publicada

- Rentabilidad y «Tarifas y facturación» abren.
- Un viaje cerrado sin marcar muestra la misma cifra en las dos pantallas.

## Vuelta atrás

Promover el despliegue anterior en Vercel y revertir el PR. La columna se puede dejar. Si ya se marcaron viajes o se
ejecutó el script, las líneas con `from_rate_card = true` siguen sumando en el código anterior (es su comportamiento con
cualquier ingreso), pero anular una marca allí no las anula: hacerlo a mano.
