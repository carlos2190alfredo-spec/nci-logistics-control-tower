-- ADR-064: días libres de demora y de detención por separado. Solo agrega columnas opcionales.
ALTER TABLE "containers" ADD COLUMN "demurrage_free_days" INTEGER;
ALTER TABLE "containers" ADD COLUMN "detention_free_days" INTEGER;
