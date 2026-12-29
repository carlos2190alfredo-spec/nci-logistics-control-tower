-- ADR-087: placa del equipo, fotos en contenedores y carga peligrosa, cambio de correo, avisos dentro de la
-- aplicación y recordatorios de vencimiento. Solo añade: no modifica ni borra filas.
-- AlterTable
ALTER TABLE "equipment" ADD COLUMN     "plate" TEXT;

-- AlterTable
ALTER TABLE "file_attachments" ADD COLUMN     "container_id" UUID,
ADD COLUMN     "hazmat_shipment_id" UUID;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "pending_email" TEXT,
ADD COLUMN     "pending_email_expires_at" TIMESTAMP(3),
ADD COLUMN     "pending_email_token_hash" TEXT;

-- CreateTable
CREATE TABLE "user_notices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "href" TEXT,
    "dedupe_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),

    CONSTRAINT "user_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expiry_reminders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "due_on" DATE NOT NULL,
    "stage" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expiry_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_notices_tenant_id_user_id_read_at_created_at_idx" ON "user_notices"("tenant_id", "user_id", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "user_notices_user_id_dedupe_key_key" ON "user_notices"("user_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "expiry_reminders_tenant_id_subject_type_subject_id_due_on_s_key" ON "expiry_reminders"("tenant_id", "subject_type", "subject_id", "due_on", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_tenant_id_plate_key" ON "equipment"("tenant_id", "plate");

-- CreateIndex
CREATE INDEX "file_attachments_container_id_idx" ON "file_attachments"("container_id");

-- CreateIndex
CREATE INDEX "file_attachments_hazmat_shipment_id_idx" ON "file_attachments"("hazmat_shipment_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_pending_email_token_hash_key" ON "users"("pending_email_token_hash");

-- AddForeignKey
ALTER TABLE "file_attachments" ADD CONSTRAINT "file_attachments_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_attachments" ADD CONSTRAINT "file_attachments_hazmat_shipment_id_fkey" FOREIGN KEY ("hazmat_shipment_id") REFERENCES "hazmat_shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_notices" ADD CONSTRAINT "user_notices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_notices" ADD CONSTRAINT "user_notices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expiry_reminders" ADD CONSTRAINT "expiry_reminders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "user_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expiry_reminders" ENABLE ROW LEVEL SECURITY;

-- El archivo enlazado a un contenedor o a una carga peligrosa tiene que ser de la misma empresa (ADR-064, SEG-04).
DROP TRIGGER "file_attachments_same_tenant" ON "file_attachments";
CREATE TRIGGER "file_attachments_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "proof_id", "container_id", "hazmat_shipment_id"
  ON "file_attachments" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips', 'proof_id', 'proofs_of_delivery', 'container_id', 'containers', 'hazmat_shipment_id', 'hazmat_shipments');
