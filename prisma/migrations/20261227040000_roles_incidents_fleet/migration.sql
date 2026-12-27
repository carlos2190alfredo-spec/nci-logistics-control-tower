-- ADR-086 (segunda tanda): roles del plan original, seguimiento de incidencias y capacidad de la flota. Solo añade.
ALTER TYPE "TenantRole" ADD VALUE IF NOT EXISTS 'COMPLIANCE';
ALTER TYPE "TenantRole" ADD VALUE IF NOT EXISTS 'MAINTENANCE';
ALTER TYPE "TenantRole" ADD VALUE IF NOT EXISTS 'FINANCE';
ALTER TYPE "TenantRole" ADD VALUE IF NOT EXISTS 'CUSTOMER_SERVICE';
ALTER TYPE "TenantRole" ADD VALUE IF NOT EXISTS 'SUPERVISOR';
ALTER TYPE "TenantRole" ADD VALUE IF NOT EXISTS 'AUDITOR';

ALTER TABLE "incidents" ADD COLUMN "root_cause" TEXT, ADD COLUMN "corrective_action" TEXT, ADD COLUMN "due_at" TIMESTAMP(3), ADD COLUMN "resolved_at" TIMESTAMP(3);

ALTER TABLE "vehicles" ADD COLUMN "capacity_kg" INTEGER;

ALTER TABLE "equipment" ADD COLUMN "capacity_kg" INTEGER, ADD COLUMN "compatible_vehicle_types" TEXT[] DEFAULT ARRAY[]::TEXT[];
