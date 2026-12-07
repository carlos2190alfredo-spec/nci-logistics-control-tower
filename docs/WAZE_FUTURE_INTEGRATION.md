# Integracion Futura con Waze

> **Obsoleto (2026-12-06):** el Waze Transport SDK terminó su soporte el 2026-11-01 y no admite registros. No hay API de ruta o ETA; solo enlaces para abrir la app (ADR-057, módulo `navigation_links`).


## Estado actual

`WazeFutureProvider` es un stub que retorna `NOT_REQUESTED`. No hace llamadas externas.

## Plan de integracion

Waze Transport SDK requiere:
1. Acuerdo de partner con Waze for Cities / Waze Transport SDK
2. Credenciales de partner
3. Implementacion del SDK como nuevo `IRouteProvider`

## Interfaz preparada

La interfaz `IRouteProvider` ya soporta Waze:

```typescript
interface IRouteProvider {
  getStatus(): RouteProviderStatus;
  estimate(request: RouteEstimateRequest): Promise<RouteEstimateResult>;
}
```

El enum `RouteProvider` en Prisma ya incluye `WAZE_FUTURE`.

## Activacion

Cuando se tenga acceso al SDK:
1. Implementar `WazeRouteProvider` reemplazando el stub
2. Agregar `WAZE_TRANSPORT_SDK_KEY` a `.env.local`
3. Agregar modo `waze` a `createRouteProvider()`
4. Las mismas protecciones de seguridad aplican (sanitizar keys, no loguear credenciales)

## Referencia

- Waze for Cities: https://www.waze.com/wazeforcities/
- Waze Transport SDK: contactar equipo de partnerships
