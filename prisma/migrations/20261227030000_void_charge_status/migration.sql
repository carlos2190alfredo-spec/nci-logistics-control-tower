-- ADR-086: los cargos anulados antes de existir el estado quedaban CERRADO en cero con la nota «Anulado: …».
-- Va aparte porque PostgreSQL no permite usar un valor de enum en la misma transacción que lo crea.
UPDATE "container_charges"
SET "status" = 'ANULADO'
WHERE "status" = 'CERRADO' AND "actual_amount" = 0 AND "notes" LIKE 'Anulado: %';
