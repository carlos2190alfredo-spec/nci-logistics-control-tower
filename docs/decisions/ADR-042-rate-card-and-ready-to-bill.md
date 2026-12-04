# ADR-042 — Tarifario simple y «Listo para facturar» (Fase 3, punto 2 de ADR-040)

Fecha: 2026-12-03 · Estado: **implementado en la rama `feat/fase2-simplificar`, sin desplegar**. Requiere migración aditiva.

## Qué resuelve
Un transportista pequeño cierra viajes pero no sabe cuáles ya puede cobrar ni a cuánto. Esta pieza le da una tarifa por cliente y tipo de servicio, una lista de viajes cerrados listos para que su contador facture, y un CSV. **No emite facturas ni se conecta a la DGI**: eso requiere revisión profesional y un PAC o el Facturador Gratuito.

## Decisiones
1. **Dos tablas aditivas** (`prisma/migrations/20261204011333_…`): `rate_cards` (una tarifa por `tenant × cliente × tipo de servicio`) y `trip_billing_marks` (una marca por viaje). Sin cambios en `trips`.
2. **Dinero en enteros** (`amount_minor`, centavos), con `CHECK` en la base (`> 0`, `<= 100.000.000`, moneda `^[A-Z]{3}$`). Ningún LLM decide ni sugiere un monto: la fija una persona autorizada.
3. **Pertenece al módulo `finance`** (menú «Dinero → Tarifas y facturación»). Fila ausente = encendido, así que los tenants existentes lo ven; los nuevos nacen apagado (ADR-039). Permisos: ver y gestionar = propietario y administrador (`tenant.finance.view/manage`); el tenant sale de la sesión y los ids del formulario se verifican contra él.
4. **«Listo» = viaje `CLOSED` con tarifa activa y sin marca.** `CLOSED` ya implica evidencia aprobada. Una tarifa inactiva equivale a «sin tarifa». Los cerrados sin tarifa se listan aparte con la indicación de definir la tarifa para que pasen a listos.
5. **Marcar como facturado congela el monto** vigente (copia en la marca) y guarda un n.º de factura opcional del sistema del contador. Es idempotente (índice único por viaje): doble clic o dos pestañas dejan una sola marca. Audita `trip.billing_mark`; el alta o cambio de tarifa audita `rate_card.create|update|activate|deactivate`.
6. **ITBMS 7 % referencial y aparte**, redondeo half-up en centavos (`itbmsMinor`). No se afirma que aplique a cada servicio.
7. **CSV** `GET /api/t/<slug>/export/billing` (mismas reglas que `finance`: propietario/administrador, módulo encendido, límite de uso, auditoría, anti-inyección de fórmulas). Monto sin separador de miles.
8. Tras marcar, la acción redirige con `?aviso=` (la fila desaparece; patrón de acciones de fila, códigos cerrados).

## Supuestos que NO eran decisión mía (reversibles; **confirmados por el dueño el 2026-12-04**: USD, ITBMS referencial, propietario/administrador editan tarifas)
- **Moneda:** USD (el balboa está a la par y circula como dólar). Se guarda por fila, así que añadir PAB no requiere migración.
- **ITBMS:** solo se muestra aparte y referencial; no se suma a nada oficial.
- **Quién edita tarifas:** propietario y administrador (no despachadores).
- Una sola tarifa por par (sin vigencias, sin escalas ni recargos): lo mínimo útil; se amplía con evidencia de uso.

## Verificación (local, 2026-12-03)
- Unitarias: `billing.test.ts` (8) + menú (11). `pnpm test`: 1922 pasan.
- BD real: `billing.db.test.ts` (7): unicidad, `CHECK`, aislamiento entre tenants, clasificación listos/sin tarifa/facturados, marca única y cascada. `pnpm test:db`: 73 pasan.
- E2E `billing.spec.ts`: BILL-001 (monto mal escrito rechazado; tarifa 1250.50; ITBMS 87.54; CSV; marca con n.º de factura y auditoría) y BILL-002 (un despachador no ve el menú, la página ni el CSV). Móvil 375 px sin desborde.
- **Staging (2026-12-04, OK del dueño):** migración aplicada tras respaldo cifrado con restauración probada; RLS activado en las dos tablas nuevas (72/72 en total) y 0 privilegios para `anon`/`authenticated`. Preview READY.
- **No verificado:** la pantalla con sesión en la nube; un contador real usando el CSV.

## Despliegue (requiere OK del dueño)
Migración aditiva: respaldo → `pnpm db:deploy` **antes** de fusionar el código (cada push a `main` despliega solo) → re-ejecutar `infra/supabase/harden.sql` con el rol `postgres` (activa RLS en las dos tablas nuevas; sin eso quedarían con la RLS por defecto del esquema) → comprobar RLS y 0 privilegios de `anon`/`authenticated`.

## Fuera de alcance
Facturación electrónica / DGI, cobros, multimoneda real, recargos y escalas, vigencias de tarifa, portal del cliente viendo tarifas.
