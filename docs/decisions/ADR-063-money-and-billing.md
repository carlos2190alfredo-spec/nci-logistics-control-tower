# ADR-063 — Dinero y facturación: centavos, anulación de líneas y «Listo para facturar» completo

- Estado: **en revisión** (rama `fase5/lote4-dinero`, sin desplegar)
- Fecha: 2026-12-12
- Alcance: FIN-01, FIN-02 y FIN-03 de la auditoría (parte del lote 4 del plan de arreglos)
- **Migración: sí, una, aditiva** (`20261212170000_financial_entry_void`)

## Contexto

Tres formularios no aceptaban centavos; una línea financiera equivocada no se podía ver ni corregir; y «Listo para facturar»
leía los 500 viajes cerrados más recientes y **después** quitaba los ya facturados, así que un viaje antiguo sin cobrar
podía desaparecer.

## Decisiones

- **Centavos (FIN-01).** Los campos de monto de rentabilidad, mantenimiento y cargos de contenedor admiten dos decimales.
  El servidor valida lo mismo y **no redondea**: más de dos decimales o un negativo se rechazan (antes el costo de
  mantenimiento y la tarifa por día inválidos se guardaban vacíos o tal cual).
- **Anulación, no edición (FIN-02).** Una línea se anula con motivo obligatorio; se guarda quién, cuándo y por qué, queda
  auditada y deja de sumar en pantalla, PDF y CSV. No se borra ni se edita ni se «des-anula»: para corregir se registra
  la línea correcta. Puede anular quien puede registrar (`tenant.finance.manage`). Pantalla nueva
  `finance/lines`, con filtro por viaje y páginas.
- **La marca «facturado» no cambia.** Su monto sale del tarifario, no de las líneas, así que anular una línea no altera
  nada ya marcado. Sí cambia la rentabilidad de periodos pasados: es el efecto buscado al corregir un error.
- **Listos para facturar (FIN-03).** La consulta excluye los marcados y pagina (50 por página) del más antiguo al más
  reciente. Los totales se calculan sobre todos los pendientes. El CSV incluye todos hasta 10 000 y por encima responde
  422 en lugar de entregar una parte.

## Despliegue

**Aplicar la migración en staging y en Production ANTES de fusionar:** `main` se despliega solo y el código nuevo lee
`voided_at`; sin la columna fallan Rentabilidad, su PDF y sus CSV. La migración no afecta al código anterior.
**Reversión:** el código anterior ignora las columnas y volvería a sumar lo anulado; revertir solo si no hay anulaciones.

## Límites

- El orden de «Listos para facturar» usa `updatedAt` del viaje (un viaje cerrado ya no se modifica).
- La paginación y el rechazo 422 del CSV no tienen E2E; la paginación se prueba contra la base de datos.
- El resto del lote 4 sigue pendiente: FIN-06, FIN-07, FIN-08, FIN-09, FIN-10, FIN-11, FIN-13 y DB-15. En particular,
  una marca «facturado» todavía no se puede anular.
