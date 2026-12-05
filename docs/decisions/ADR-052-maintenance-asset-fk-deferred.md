# ADR-052 — Clave foránea orden de mantenimiento → activo: diferida

Fecha: 2026-12-05 · Estado: **diferida (no se implementa)** · Contexto: pendiente de ADR-048/049 («clave foránea orden→activo, migración + relleno»).

## Decisión
No se añade una clave foránea (`vehicleId`/`equipmentId`) a `MaintenanceOrder`. Las órdenes siguen enlazando al activo por `assetType + assetCode` (texto), con la validación al crear (ADR-048), la comparación sin distinguir mayúsculas/espacios y la corrección de huérfanas (ADR-049).

## Por qué
La clave foránea solo protegería contra dos eventos que hoy **no pueden ocurrir**:
1. *Renombrar el código de un activo.* El código es inmutable: la edición de vehículos y equipos solo cambia placa y tipo (`vehicleUpdateSchema`/`equipmentUpdateSchema` no llevan `code`; `fleet-actions.ts`).
2. *Borrar un activo.* Los activos nunca se borran: se inactivan (`status = "INACTIVE"`). Solo el reinicio de datos demo borra vehículos, y borra también las órdenes del tenant.

A cambio exigiría una migración en la base compartida (staging = Production), un relleno de las órdenes antiguas (las huérfanas quedarían sin enlace), y tocar todos los consumidores del código de activo (guarda de asignación, rentabilidad, servicios por vencer, bandeja). Riesgo y costo sin beneficio observable.

## Cuándo reabrirla (disparadores)
- Se permite editar el `code` de un vehículo o equipo.
- Se permite borrar activos (o fusionar duplicados).
- Aparece una consulta que necesite unir órdenes con datos del activo y el texto sea un cuello de botella medido.
En cualquiera de esos casos: columnas nulas con `ON DELETE SET NULL`, relleno por código normalizado, dejar `assetCode` como instantánea, y CHECK de que solo una de las dos claves esté presente.

## Alternativas descartadas
- *FK ahora, sin consumidores:* añade columnas que nadie lee y que pueden divergir del texto.
- *Reemplazar `assetCode` por la FK:* rompe órdenes antiguas y toda la lógica construida en ADR-045 a ADR-050.
