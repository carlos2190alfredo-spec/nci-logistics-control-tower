# ADR-039 — Navegación única y módulos opcionales por tenant (Fase 2, primer corte)

Fecha: 2026-12-03 · Estado: **corte 1 implementado en la rama `feat/fase2-simplificar`** (sin fusionar ni desplegar) · Contexto: Fase 2 «simplificar» del plan de producto (ADR-038 cerró la Fase 1).

## Problema
El menú del tenant tenía cinco grupos (Operación, Mi negocio, Experiencias, Administración…) con 17 ítems visibles para todos, incluidos módulos que casi ninguna empresa pequeña usa el primer día (contenedores, hazmat, mantenimiento, cumplimiento, rentabilidad). `TenantFeature` existía pero solo se mostraba en Configuración: no apagaba nada.

## Decisiones
1. **Una sola navegación** con seis secciones: Hoy · Viajes · Clientes · Flota y conductores · Dinero · Configuración (`src/lib/ui/tenant-nav.tsx`). Se conservan todas las rutas y etiquetas (los E2E dependen de ellas); solo cambia la agrupación. Los grupos vacíos desaparecen.
2. **Módulos opcionales** (`src/lib/modules.ts`): `containers`, `hazmat`, `maintenance`, `compliance`, `finance`. Se guardan en `TenantFeature` con clave `module.<key>`; **sin migración de esquema**.
3. **Resolución:** fila presente → manda `enabled`; fila ausente → encendido (los tenants existentes conservan lo que usan, sin tocar datos); **tenants nuevos** nacen con las cinco filas en `enabled=false` (`newTenantModuleFeatureRows`, usado en `actions.ts` y `tenant-actions.ts`).
4. **Ocultar no es autorizar.** El menú filtra por módulo (contexto de cliente alimentado por el layout del servidor) y el servidor responde 404 a las páginas del módulo apagado (`requireModuleEnabled`), a sus PDF (`finance`, `compliance`) y a sus exportaciones CSV (`containers`, `hazmat`, `finance`). Los permisos por rol siguen siendo la barrera real.
5. **Encendido/apagado** por quien tiene `tenant.settings.edit` (propietario y administrador), desde Configuración → Módulos (`setTenantModuleAction`, con auditoría `module.enable|disable`). Apagar conserva los datos.
6. Sin dependencias ni integraciones nuevas. Sin cambios en `schema.prisma`.

## Residual conocido (no resuelto en este corte)
- Las **server actions** de un módulo apagado siguen ejecutables por quien tenga el rol (solo se ocultan páginas, PDF y CSV). Es una simplificación de interfaz, no un control de seguridad; si el dueño exige bloqueo duro, añadir la guarda en cada acción del módulo.
- Las vistas que cruzan módulos (Resumen con tarjetas de contenedores/hazmat/cumplimiento, enlaces cruzados, mapa de asignación con mantenimiento) siguen mostrando sus datos aunque el módulo esté apagado.
- Los menús de `/admin` (`tenant-admin-nav`) y de plataforma no se tocaron.

## Pendiente de la Fase 2 (siguientes cortes, requieren diseño con el dueño)
Tablero de despacho por fases · estados en 3 capas (solicitud / viaje / entrega) · 4 perfiles visibles (Dueño, Despacho, Conductor, Cliente) · tarjetas del Resumen sujetas a módulos.

## Verificación (2026-12-03)
`tsc` y `eslint` limpios; Vitest 1897 pasan (incluye 6 de `modules`, 4 nuevas de menú); `pnpm test:db` 66 pasan (4 nuevas de módulos con PostgreSQL real); `security:check` y `pnpm build` pasan. Navegador (dev local, cuenta demo de operaciones): menú con las seis secciones; con `hazmat` y `finance` apagados en la BD local el ítem desaparece, `/hazmat` y `/api/.../export/hazmat` dan 404 y `/export/containers` (encendido) 200. E2E selectivas (`panama-modules`, `runtime-auth-isolation`, `catalog-access`, `onboarding-journey`): 20 de 20 pasan tras instalar el Chromium de Playwright con autorización del dueño; la suite E2E completa no se corrió. Alternar los módulos desde la pantalla de Configuración (requiere propietario con MFA) no se probó en navegador: la acción se verificó por tipos y la lógica por pruebas.
