# ADR-048 — El código del activo de una orden de mantenimiento debe existir en la flota

Fecha: 2026-12-04 · Estado: **propuesto (rama `fase4/maintenance-asset-validation`, sin migración)** · Contexto: pendiente declarado en ADR-046 («el código de la orden es texto libre; un código sin activo se marca pero no se evita»).

## Problema
El formulario «Registrar orden de mantenimiento» aceptaba cualquier texto como código del activo. Eso tenía dos consecuencias de seguridad operativa, no solo estéticas:
1. **La orden no bloqueaba nada.** La guarda de asignación (`actions.ts`) busca órdenes abiertas con `assetCode` **exacto** igual a `vehicle.code` / `equipment.code`. Una orden escrita «vh-1», con un espacio o con la placa en vez del código nunca bloqueaba la asignación del vehículo real.
2. **No contaba en la rentabilidad ni en «Servicios por vencer».** ADR-045/046 comparan por código normalizado; un código inexistente aparecía como «sin activo» o simplemente no se asociaba.

## Decisiones
1. **Se valida en el servidor contra la flota del tenant.** La acción resuelve el texto contra los vehículos o equipos **del tenant de la sesión** (`tenantId` sale de la ruta y la membresía, nunca del formulario) y rechaza lo que no existe con un mensaje junto al campo («No hay ningún vehículo con el código «X» en su flota…»).
2. **Se guarda el código canónico de la flota**, no lo que se escribió: sin distinguir mayúsculas ni espacios en los extremos. Así la guarda exacta de asignación siempre encuentra la orden.
3. **En vehículos también sirve la placa** (lo que la gente suele escribir); se guarda el código del vehículo y el mensaje de éxito lo dice. En equipos solo el código. Un código de la flota gana siempre sobre una placa.
4. **Ambigüedad → se pide el código exacto** en vez de adivinar (dos códigos que solo difieren en mayúsculas, o dos placas iguales tras normalizar). Si uno coincide exactamente con lo escrito, se usa ese.
5. **El tipo de activo importa:** un código de vehículo no sirve como equipo y viceversa.
6. **Regla pura y probada** (`src/lib/fleet/asset-code.ts`, `resolveFleetAssetCode`), separada de la consulta (`findFleetAssetCandidates`, en `maintenance-data.ts`, acotada por `tenantId`).
7. **Interfaz:** el formulario pasa a `ServerForm` (ADR-035): el error se muestra junto al campo, **lo escrito no se pierde**, y el éxito confirma el código guardado. El campo sugiere los códigos de la flota con un `<datalist>`; no es un filtro de seguridad, solo ayuda.
8. **Auditoría:** `maintenance.create` guarda el código canónico y, si difiere, `typedAs` con lo escrito.
9. **Corrección incluida:** la casilla «Bloquea el equipo para asignación» se leía como `formData.get("blocksAsset") !== "off"`, y una casilla desmarcada no envía nada, de modo que siempre quedaba en «sí». Con `parseForm` (casillas booleanas) desmarcarla ahora funciona.
10. **Sin migración y sin tocar datos existentes.** Las órdenes ya guardadas con códigos fuera de la flota no se modifican; la rentabilidad por activo sigue marcándolas como «sin activo» (ADR-046).

11. **La casilla falla hacia «bloquea»:** el formulario envía un marcador (`blocksAssetSent`); sin él (pestaña vieja tras un despliegue, cliente directo) la orden queda bloqueante, que es el valor seguro.

## Alternativas descartadas
- *Solo avisar y guardar igual:* la orden seguiría sin bloquear la asignación; el aviso se ignora.
- *Menú desplegable en vez de texto:* con flotas grandes es incómodo y no admite la placa; el `<datalist>` da la ayuda sin quitar la validación del servidor.
- *Clave foránea de la orden al vehículo/equipo:* es el diseño correcto a largo plazo, pero exige migración y rellenar datos históricos con códigos que no coinciden; se difiere (ver pendientes).
- *Normalizar en la guarda de asignación en vez de al crear:* oculta el dato sucio en la base y deja la rentabilidad y los servicios por vencer con el mismo problema.

## Pendiente / riesgos
- **Las órdenes antiguas con código inexistente siguen ahí** (no se migran) y la guarda de asignación sigue comparando de forma exacta, así que **esas órdenes viejas continúan sin bloquear**. Opciones: reporte de órdenes huérfanas para que el dueño las corrija, o hacer la guarda insensible a mayúsculas (cambio de seguridad que requiere su propia prueba).
- Un código de flota guardado con espacios internos dobles no coincidiría (el texto escrito se colapsa); no se espera en la práctica.
- Las sugerencias del campo mezclan vehículos y equipos, no incluyen placas y se limitan a 500 por tipo.
- Si un activo se **renombra** o se elimina después, las órdenes previas conservan el código viejo (no hay clave foránea). Es la razón de fondo para considerar la relación formal en una fase posterior.
- Las órdenes creadas por otras vías (importaciones, seeds, scripts) no pasan por esta validación; hoy no hay otra vía en la interfaz.
- No se verificó con datos reales de una flota.

## Revisión independiente (2026-12-04)
Sin hallazgos críticos ni altos; sin fugas entre tenants ni evasión de la validación (el resolvedor vuelve a comparar en JS, así que un comodín de `ILIKE` no cuela). Medios: (1) las órdenes previas con código mal escrito siguen sin bloquear → documentado arriba como pendiente; (2) la casilla `blocksAsset` fallaba hacia «no bloquea» si el campo no llegaba → corregido con el marcador (decisión 11). Bajos documentados: espacios internos, desempate código/placa silencioso (documentado y probado), lista de sugerencias limitada, la prueba de auditoría solo comprueba la presencia de `typedAs`. El revisor no ejecutó las pruebas de BD ni E2E.

## Verificación (local, 2026-12-04)
Unitarias: `asset-code.test.ts` (10: código exacto, mayúsculas y espacios, placa, placa en equipo rechazada, código sobre placa, inexistente, vacío, flota vacía, ambigüedad por mayúsculas y por placa duplicada). BD real: `maintenance-asset-code.db.test.ts` (5: canónico por mayúsculas, placa, separación vehículo/equipo, inexistente, nunca cruza tenants). E2E `MAINT-ASSET-001`: código inexistente rechazado con el texto conservado y sin orden creada; mayúsculas/espacios y placa guardan el código canónico; un vehículo no sirve como equipo; casilla desmarcada guarda `blocksAsset=false`; auditoría con `typedAs`. `service-due.spec.ts` actualizado (ahora crea el vehículo en la flota). Detalle en `docs/VERIFICATION_LATEST.md`.
