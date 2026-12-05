-- CreateIndex
CREATE INDEX "trips_tenant_id_scheduled_at_idx" ON "trips"("tenant_id", "scheduled_at");
