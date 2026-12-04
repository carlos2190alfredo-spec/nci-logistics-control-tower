# ADR-040 — Fase 3: valor para el sector sin costo nuevo (PROPUESTA)

Fecha: 2026-12-03 · Estado: **propuesta, no implementada** (salvo la bandeja «Requiere atención hoy», que no necesita decisión y se entrega con la Fase 2) · Contexto: plan de producto en 3 fases; Fases 1 y 2 hechas.

## Alcance propuesto (orden de menor a mayor riesgo)
1. **Bandeja «Requiere atención hoy»** (hecha en la Fase 2, `src/lib/domain/attention.ts`): reglas deterministas, sin IA, sin migración.
2. **(Hecho en la rama, ADR-042, con supuestos reversibles)** **Tarifario simple + «Listo para facturar» + CSV.** Tabla nueva `rate_cards` (cliente × tipo de servicio → monto en unidades mínimas + moneda); un viaje CLOSED con evidencia aprobada pasa a «Listo para facturar»; exportación CSV para el contador. **No emite factura ni se conecta a la DGI** (requiere revisión profesional y un PAC o el Facturador Gratuito). Migración aditiva. Dinero en enteros; ningún LLM decide un monto.
3. **Enlace de seguimiento firmado** para el cliente final (sin cuenta) y **correos en hitos** (confirmado, en ruta, entregado). Tabla nueva de tokens con caducidad y revocación; URL sin datos personales; el correo sale por Resend, ya contratado.
4. **Posición del conductor en los cambios de estado** (no seguimiento continuo): una lectura puntual al avanzar de estado, con consentimiento explícito.

## Decisiones que necesita el dueño antes de construir (no las tomo yo)
- **Ley 81 (datos personales, Panamá) y ubicación del conductor (punto 4):** requiere texto de consentimiento y base legal revisados por un profesional. Hasta entonces no se implementa.
- **Correos a clientes finales (punto 3):** es comunicación saliente a terceros nueva; confirmar remitente, contenido y quién puede activarla por tenant (propuesta: módulo opcional apagado por defecto).
- **Tarifario (punto 2):** confirmar la moneda (USD/PAB), si el ITBMS 7 % se muestra aparte y quién edita las tarifas (propuesta: propietario/administrador).
- **Costo:** sin servicios nuevos. ClamAV en Fly.io sigue pendiente de la tarjeta (ver HANDOFF).

## Fuera de alcance (se mantiene)
WhatsApp real, telemetría GPS continua, más roles/módulos/modelos de IA, rediseño total.
