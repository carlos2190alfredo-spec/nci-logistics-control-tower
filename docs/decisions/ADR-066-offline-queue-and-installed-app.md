# ADR-066: Cola sin conexión y aplicación instalada

**Estado:** Aceptado
**Fecha:** 2026-12-13
**Contexto:** lote 7 del plan de arreglos (COD-06, COD-07, COD-08, UI-01, UI-02, UI-03, UI-06, UI-09, SEG-09, DB-12)
**Relacionados:** ADR-011 (cola sin conexión), ADR-012 (fotos en el teléfono), ADR-015 (actualización de la PWA)

### Decisiones

1. **Endpoints de la cola responden 401/403 JSON, sin redirigir** (`getApiTenantAccess`). Con la redirección, el
   teléfono recibía el HTML de `/login` y reintentaba sin decir nada. La cola conserva lo guardado, lo dice y ofrece
   «Iniciar sesión para enviar». Con la sesión vencida no se aplica la espera creciente.
2. **Se valida comando por comando.** Un comando inválido se rechaza solo (`REJECTED` / `INVALID_PAYLOAD`); antes, un
   400 dejaba el lote entero reintentando para siempre. **Cambia el contrato:** un comando inválido ya no devuelve 400;
   el 400 queda para un sobre inválido o un comando sin clave. Los campos de incidencia declaran `maxLength={500}`.
3. **El recibo se reclama primero y en la misma transacción que el efecto** (cola de oficina). Dos envíos simultáneos
   de la misma clave producen un solo registro. Un código repetido o un dato inválido queda como rechazo definitivo;
   un fallo temporal no deja recibo. La auditoría se escribe después de confirmar.
4. **La cola se ve.** La oficina tiene un panel con cada acción, el motivo y «Descartar». El conductor ve sus pasos
   con la referencia del viaje, y el botón calcula las opciones con lo que ya guardó (estado proyectado). El mismo paso
   no se encola dos veces y un paso no adelanta a otro anterior del mismo viaje. También cuentan los pasos
   confirmados después de leer los datos en pantalla: sin eso, un segundo toque con mala señal reenviaba el anterior.
5. **La pantalla «Sin conexión» es HTML autónomo** (`src/app/offline/route.ts`): sin scripts ni hojas de estilo.
   `/login` sale de la caché. `CACHE_VERSION` sube a `nci-lct-v5`. El service worker sigue sin guardar respuestas
   privadas: solo devuelve `/offline` cuando una navegación privada falla.
6. **La app instalada arranca en `/inicio`**, que redirige según la sesión. El manifiesto conserva `id: "/login"` para
   que las instalaciones existentes sigan siendo la misma app.
7. **Aviso de versión nueva** comparando `GET /api/version` al volver a la app, al recuperar la señal y cada cinco
   minutos. Solo avisa; no recarga sola. En Vercel usa las variables de sistema del despliegue.
8. **Al salir el teléfono queda limpio**: colas y fotos de la persona. Si hay algo sin enviar (o rechazado sin
   descartar) pregunta antes. Las fotos de más de 7 días se purgan al abrir la app (regla de ADR-012 que no se
   cumplía), **también si no se enviaron**.

### Fuera de alcance

- **D9 (decidido después, ver ADR-071).** En el momento de este ADR seguía sin decidir: abrir la app del conductor sin señal pide guardar un «cascarón» en el teléfono. Hoy,
  recargar sin señal muestra «Sin conexión»; lo guardado sobrevive y se envía al volver.
- Las exportaciones y el PDF son navegaciones del navegador y siguen redirigiendo a `/login`.
- La limpieza al salir depende del botón «Salir»: una sesión que caduca no borra nada, para no perder lo pendiente.

### Límites conocidos

- La E2E simula la falta de señal con Playwright; no se probó en un teléfono real ni con una app instalada.
- El aviso de versión se probó sustituyendo la respuesta de `/api/version`, no con dos despliegues reales.
