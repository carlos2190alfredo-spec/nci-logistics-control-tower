-- ADR-082: la tilde que faltaba en el pie por defecto.
-- Aditiva: cambia el valor por defecto de la columna y corrige solo las filas con el texto por defecto exacto.
-- Un pie personalizado (aunque contenga "Tecnologia") no se toca.
ALTER TABLE "tenant_branding" ALTER COLUMN "footer_text" SET DEFAULT 'Tecnología desarrollada por NCI Automation';

UPDATE "tenant_branding"
SET "footer_text" = 'Tecnología desarrollada por NCI Automation'
WHERE "footer_text" = 'Tecnologia desarrollada por NCI Automation';
