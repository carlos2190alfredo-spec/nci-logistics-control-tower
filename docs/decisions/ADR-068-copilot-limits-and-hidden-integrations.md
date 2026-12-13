# ADR-068 — Copiloto visible y acotado; integraciones ocultas (lote 9)

Fecha: 2026-12-13 · Estado: aceptada (el dueño aprobó el lote 9: copiloto «arreglarlo», integraciones «ocultarlas»)

## Contexto

La auditoría encontró que el copiloto no mostraba ningún resultado, que habría enviado nombres y datos al proveedor
externo sin límite de uso ni de gasto, y que las integraciones se podían activar sin que existiera proveedor.

## Decisiones

1. **Informe local por defecto.** Las reglas calculan un informe (resumen, detalle, qué hacer, prioridad) que se ve en
   la pantalla. No se guarda: en la base queda solo el registro de la invocación. No requiere migración.
2. **IA externa apagada hasta la revisión legal.** Además del permiso de la empresa y de la clave, hace falta
   `AI_EXTERNAL_LEGAL_REVIEW=approved`. Sin eso no se usa ni se puede conceder el permiso (retirarlo sí).
3. **Qué puede salir:** totales, valores de enumeraciones y conductores como «Conductor N». Ningún nombre, dirección
   ni texto escrito por personas. El nombre se repone aquí al recibir la respuesta. El permiso pasa a la versión 2.
4. **Topes:** 10 solicitudes por persona cada 10 minutos; 50 al proveedor externo por empresa y día
   (`AI_DAILY_REQUEST_LIMIT`); sin reintentos automáticos. Los contadores de gasto (`cost.*`) fallan cerrados.
5. **Registro:** `BLOCKED` (con motivo) y `FALLBACK` (con el código del proveedor), y tamaños reales.
6. **Integraciones:** `CONNECTORS_WITH_PROVIDER` está vacío. Sin proveedor la sección no aparece, sus páginas dan 404 y
   sus acciones se rechazan. Las filas existentes no se tocan.
7. **Rutas:** se mira lo ya calculado antes de llamar; Google tiene 8 s de límite y topes de uso. La tarjeta de
   estimación solo aparece si el viaje tiene paradas o una estimación.
8. **Código sin salida retirado:** análisis de riesgo y explicación de recomendación por IA, aceptar o anular una
   recomendación (sin botones) y `getRouteStatusAction`.

## Pendiente

- Revisión legal (Ley 81) antes de poner `AI_EXTERNAL_LEGAL_REVIEW`; enviar texto escrito por personas necesitaría
  volver a decidirlo.
- No hay pantalla para crear paradas de un viaje (`saveTripStopsAction` existe y está probada).
- Los valores `DRAFT` (solicitud) e `INFORMATION_REQUIRED` (viaje) siguen sin uso: quitarlos pide migración.
- No probado contra DeepSeek real: todo con proveedor simulado.
