-- ADR-086: logotipo por empresa, reglas de documentos, estado «anulado» de un cargo y textos legales.
-- Solo añade: no modifica ni borra filas.
ALTER TABLE "tenant_branding" ADD COLUMN "logo_key" TEXT, ADD COLUMN "logo_mime" TEXT, ADD COLUMN "logo_updated_at" TIMESTAMP(3);

ALTER TABLE "compliance_rules" ADD COLUMN "entity_type" TEXT, ADD COLUMN "document_type" TEXT;

ALTER TYPE "ContainerChargeStatus" ADD VALUE IF NOT EXISTS 'ANULADO';

CREATE TYPE "LegalDocumentKind" AS ENUM ('PRIVACY', 'TERMS');

CREATE TABLE "legal_documents" (
    "id" UUID NOT NULL,
    "kind" "LegalDocumentKind" NOT NULL,
    "body" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "published_by_id" UUID,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "legal_documents_kind_version_key" ON "legal_documents"("kind", "version");

ALTER TABLE "legal_documents" ENABLE ROW LEVEL SECURITY;
