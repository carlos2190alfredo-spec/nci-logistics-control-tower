-- Unir facturación y rentabilidad (ADR-081, FIN-13). Solo agrega una columna con valor por defecto:
-- las líneas existentes quedan como «escritas por una persona» (false). El código anterior la ignora.
ALTER TABLE "trip_financial_entries"
  ADD COLUMN "from_rate_card" BOOLEAN NOT NULL DEFAULT false;
