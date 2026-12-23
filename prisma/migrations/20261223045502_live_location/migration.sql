-- ADR-073: ubicación en vivo del conductor. Solo crea tablas nuevas: no toca ni borra filas existentes.

-- CreateTable
CREATE TABLE "driver_live_location_consents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "text_version" VARCHAR(40) NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "paused_at" TIMESTAMP(3),
    "resumed_at" TIMESTAMP(3),

    CONSTRAINT "driver_live_location_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_location_devices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3),

    CONSTRAINT "driver_location_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_live_positions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy_m" DOUBLE PRECISION,
    "source" VARCHAR(10) NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_live_positions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "driver_live_location_consents_tenant_id_user_id_key" ON "driver_live_location_consents"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "driver_location_devices_code_hash_key" ON "driver_location_devices"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "driver_location_devices_tenant_id_user_id_key" ON "driver_location_devices"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "trip_live_positions_tenant_id_trip_id_captured_at_idx" ON "trip_live_positions"("tenant_id", "trip_id", "captured_at");

-- CreateIndex
CREATE INDEX "trip_live_positions_tenant_id_driver_id_idx" ON "trip_live_positions"("tenant_id", "driver_id");

-- CreateIndex
CREATE INDEX "trip_live_positions_tenant_id_user_id_idx" ON "trip_live_positions"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "trip_live_positions_captured_at_idx" ON "trip_live_positions"("captured_at");

-- CreateIndex
CREATE UNIQUE INDEX "trip_live_positions_trip_id_driver_id_captured_at_key" ON "trip_live_positions"("trip_id", "driver_id", "captured_at");

-- AddForeignKey
ALTER TABLE "driver_live_location_consents" ADD CONSTRAINT "driver_live_location_consents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_live_location_consents" ADD CONSTRAINT "driver_live_location_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_location_devices" ADD CONSTRAINT "driver_location_devices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_location_devices" ADD CONSTRAINT "driver_location_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rangos geográficos válidos y origen conocido.
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_latitude_range" CHECK ("latitude" >= -90 AND "latitude" <= 90);
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_longitude_range" CHECK ("longitude" >= -180 AND "longitude" <= 180);
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_accuracy_range" CHECK ("accuracy_m" IS NULL OR ("accuracy_m" >= 0 AND "accuracy_m" <= 100000));
ALTER TABLE "trip_live_positions" ADD CONSTRAINT "trip_live_positions_source_known" CHECK ("source" IN ('APP', 'DEVICE'));

-- DB-08 (ADR-067): un punto no puede apuntar al viaje ni al conductor de otra empresa.
CREATE TRIGGER "trip_live_positions_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "driver_id"
  ON "trip_live_positions" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips', 'driver_id', 'drivers');

-- DB-09: RLS en toda tabla nueva, sin políticas.
ALTER TABLE "driver_live_location_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_location_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trip_live_positions" ENABLE ROW LEVEL SECURITY;
