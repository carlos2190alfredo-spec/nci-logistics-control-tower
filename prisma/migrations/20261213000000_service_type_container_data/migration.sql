-- ADR-065 (COD-17): cada tipo de servicio dice si la solicitud pide datos de contenedor.
-- Aditiva: columna nueva con valor por omisión; solo se marca en las dos plantillas de contenedor.
ALTER TABLE "service_types" ADD COLUMN "requires_container_data" BOOLEAN NOT NULL DEFAULT false;

UPDATE "service_types" SET "requires_container_data" = true WHERE "code" IN ('CONTAINER', 'EMPTY_RETURN');
