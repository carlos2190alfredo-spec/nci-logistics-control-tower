# Demo Data Guide

## Scripts

| Comando | Descripcion |
|---------|-------------|
| `pnpm demo:seed` | Genera datos demo extendidos (horarios, estimaciones, recomendaciones, feedback) |
| `pnpm demo:reset` | Elimina datos demo extendidos (preserva tenants y viajes base) |
| `pnpm demo:status` | Muestra conteos de datos por tenant demo |

## Prerequisitos

Ejecutar primero el seed base:

```bash
pnpm db:seed
```

Esto crea los tenants demo (Panatruck Demo, TransLogistica Demo), usuarios, conductores, vehiculos y viajes.

## Recorrido de la entrega (datos de `pnpm db:seed`)

El seed necesita el almacén levantado: guarda una foto ficticia y una firma inventada en las entregas de Panatruck Demo.

1. Entrar como `operaciones@panatruck.local`, abrir en Viajes `PANATRUCK-DEMO-TR-0007`, mirar la foto y pulsar
   «Aprobar evidencia y generar POD».
2. Entrar como `cliente@clienteportuario.local`, buscar `TR-0007` en el portal y descargar el PDF de entrega de ese viaje.
   En el teléfono, la barra inferior lleva a Solicitar, Servicios y Documentos.

`PANATRUCK-DEMO-TR-0008` ya está cerrado, con foto y PDF (su cliente no tiene usuario de portal). Repetir el seed no
duplica nada ni deshace una aprobación. Los viajes de demostración vuelven a su estado inicial, salvo aquellos en los que
alguien registró una entrega durante un ensayo; para empezar otra vez desde cero, `pnpm db:reset`.

## demo:seed

Genera sobre los datos base:

- **Horarios laborales**: 5 dias/semana (Lun-Vie, 06:00-18:00) para cada conductor
- **Estimaciones de ruta**: SIMULATED para viajes activos
- **Recomendaciones de conductor**: 3 candidatos por viaje con scores (90/75/60)
- **Feedback**: 6 entries con tipos variados (BUG, FEATURE_REQUEST, UX, etc.)
- **AI settings**: habilita IA para tenants demo

Es idempotente: si los datos ya existen, los omite.

## demo:reset

Elimina datos creados por `demo:seed`:
- AI invocations y usage daily
- Recomendaciones de conductor
- Estimaciones de ruta
- Horarios laborales
- Alertas operativas
- Feedback
- AI settings

No toca: tenants, usuarios, conductores, vehiculos, viajes, incidentes, PODs.

## demo:status

Muestra un resumen por tenant demo:

```
=== Panatruck Demo (panatruck-demo) ===
  Usuarios:          4
  Conductores:       5
  Vehiculos:         5
  Clientes:          3
  Viajes:            10
  Horarios:          25
  Estimaciones ruta: 5
  Recomendaciones:   15
  ...
```

## Credenciales demo

Documentadas en `prisma/seed.ts`:

| Email | Password | Rol |
|-------|----------|-----|
| platform@nci.local | NCIPlatform2026! | Platform Super Admin |
| owner@panatruck.local | PanatruckOwner2026! | Tenant Owner |
| operaciones@panatruck.local | Operaciones2026! | Operations Manager |
| despacho@panatruck.local | Despacho2026! | Dispatcher |
| conductor1@panatruck.local | Conductor2026! | Driver |
