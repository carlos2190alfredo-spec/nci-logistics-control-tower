# ADR-071: Ver el viaje al abrir la app sin señal

**Estado:** propuesto en PR, sin migración, sin servicios nuevos
**Fecha:** 2026-12-23
**Contexto:** D9, que ADR-066 dejó sin decidir. El dueño decidió: «que vea su viaje».
**Relacionados:** ADR-011, ADR-066

## Decisiones

1. **Sigue sin guardarse ninguna página con sesión.** Se añaden dos archivos públicos sin datos,
   `public/offline-driver.html` y `public/offline-driver.js`, que el service worker precarga. `CACHE_VERSION` sube a
   `nci-lct-v6`.
2. **Solo las entradas del conductor** (`/inicio` y `/t/<empresa>/driver`) muestran esa pantalla cuando fallan sin red.
   El resto sigue con `/offline`.
3. **Lo que se guarda en el teléfono** (un solo registro en `localStorage`, `nci-lct:driver-view`): por viaje sin
   cerrar, referencia, estado, origen, destino, hora programada y unidad; y los identificadores de usuario y empresa
   para saber de quién es. No se guardan cliente, ids de viaje, correo, eventos, evidencia ni incidencias. Solo para
   el rol conductor con ficha: propietario y despacho, que en esa pantalla ven los viajes de todos, no generan copia.
4. **Se borra** al salir, al mostrar la pantalla de acceso o de invitación (por ahí pasa quien cambia de usuario o
   tiene la sesión vencida o revocada), al abrir una pantalla de oficina o portal de otra persona o empresa, y cuando
   quien abre la app del conductor no es un conductor.
5. **Caduca a las 24 horas** de la última lectura con señal. Caducada, no se muestra y se borra.
6. **Es de solo lectura.** No se cambia el estado ni se sube evidencia desde esta pantalla. Muestra cuántos pasos de
   cada viaje siguen guardados sin enviar, para que el estado no parezca perdido.

## Límites

- Si la sesión se revoca o el viaje se reasigna mientras el teléfono está sin señal, la copia sigue visible hasta que
  vuelva la señal o caduque. La pantalla dice de cuándo es.
- La copia no va cifrada: quien tenga el teléfono desbloqueado la ve, igual que la app abierta.
- Hace falta haber abierto «Mis viajes» con señal después de instalar esta versión.
- La falta de señal se simula con Playwright; no se probó en un teléfono real ni como app instalada.
