-- Anulación auditada de líneas financieras (ADR-063, FIN-02). Solo agrega columnas opcionales:
-- las filas existentes quedan vigentes (voided_at NULL).
ALTER TABLE "trip_financial_entries"
  ADD COLUMN "voided_at" TIMESTAMP(3),
  ADD COLUMN "voided_by_id" UUID,
  ADD COLUMN "void_reason" VARCHAR(300);
