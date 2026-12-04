-- CreateTable
CREATE TABLE "tracking_links" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "recipient_email" VARCHAR(254),
    "created_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "last_viewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_notifications" (
    "id" UUID NOT NULL,
    "link_id" UUID NOT NULL,
    "to_status" "TripStatus" NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_location_consents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "text_version" VARCHAR(40) NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "driver_location_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_status_positions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "trip_event_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "to_status" "TripStatus" NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy_m" DOUBLE PRECISION,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_status_positions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tracking_links_token_hash_key" ON "tracking_links"("token_hash");

-- CreateIndex
CREATE INDEX "tracking_links_tenant_id_trip_id_idx" ON "tracking_links"("tenant_id", "trip_id");

-- CreateIndex
CREATE INDEX "tracking_links_expires_at_idx" ON "tracking_links"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_notifications_link_id_to_status_key" ON "tracking_notifications"("link_id", "to_status");

-- CreateIndex
CREATE UNIQUE INDEX "driver_location_consents_tenant_id_user_id_key" ON "driver_location_consents"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "trip_status_positions_trip_event_id_key" ON "trip_status_positions"("trip_event_id");

-- CreateIndex
CREATE INDEX "trip_status_positions_tenant_id_trip_id_created_at_idx" ON "trip_status_positions"("tenant_id", "trip_id", "created_at");

-- CreateIndex
CREATE INDEX "trip_status_positions_tenant_id_driver_id_idx" ON "trip_status_positions"("tenant_id", "driver_id");

-- CreateIndex
CREATE INDEX "trip_status_positions_created_at_idx" ON "trip_status_positions"("created_at");

-- AddForeignKey
ALTER TABLE "tracking_links" ADD CONSTRAINT "tracking_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_links" ADD CONSTRAINT "tracking_links_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_notifications" ADD CONSTRAINT "tracking_notifications_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "tracking_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_location_consents" ADD CONSTRAINT "driver_location_consents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_location_consents" ADD CONSTRAINT "driver_location_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_status_positions" ADD CONSTRAINT "trip_status_positions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_status_positions" ADD CONSTRAINT "trip_status_positions_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_status_positions" ADD CONSTRAINT "trip_status_positions_trip_event_id_fkey" FOREIGN KEY ("trip_event_id") REFERENCES "trip_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rangos geográficos válidos (ADR-044): una lectura fuera de rango nunca llega a la tabla.
ALTER TABLE "trip_status_positions" ADD CONSTRAINT "trip_status_positions_latitude_range" CHECK ("latitude" >= -90 AND "latitude" <= 90);
ALTER TABLE "trip_status_positions" ADD CONSTRAINT "trip_status_positions_longitude_range" CHECK ("longitude" >= -180 AND "longitude" <= 180);
ALTER TABLE "trip_status_positions" ADD CONSTRAINT "trip_status_positions_accuracy_range" CHECK ("accuracy_m" IS NULL OR ("accuracy_m" >= 0 AND "accuracy_m" <= 100000));

-- RLS activado en la propia migración (defensa en profundidad): el rol de la aplicación es dueño de las
-- tablas y no se ve afectado; `anon`/`authenticated` quedan sin acceso aunque `harden.sql` no se ejecute.
ALTER TABLE "tracking_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tracking_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_location_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trip_status_positions" ENABLE ROW LEVEL SECURITY;
