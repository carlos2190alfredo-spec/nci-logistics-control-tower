-- DB-08 (resto): el disparador `nci_same_tenant` (ADR-067) en las demás referencias entre tablas de una empresa, y
-- DB-10: índices por viaje para las relaciones que Prisma carga solo por `trip_id`. No borra ni modifica filas.
-- Antes de aplicarla sobre datos reales: `pnpm db:precheck` (solo lectura). Con una fila cruzada falla entera.

CREATE TRIGGER "customer_memberships_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id"
  ON "customer_memberships" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts');

CREATE TRIGGER "customer_contacts_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id"
  ON "customer_contacts" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts');

CREATE TRIGGER "service_requests_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "service_type_id"
  ON "service_requests" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts', 'service_type_id', 'service_types');

CREATE TRIGGER "trip_events_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "trip_events" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "trip_locations_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "trip_locations" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "trip_stops_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "trip_stops" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "trip_route_estimates_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "trip_route_estimates" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "trip_stop_estimates_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "stop_id"
  ON "trip_stop_estimates" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips', 'stop_id', 'trip_stops');

CREATE TRIGGER "incidents_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "trip_id"
  ON "incidents" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts', 'trip_id', 'trips');

CREATE TRIGGER "proofs_of_delivery_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "proofs_of_delivery" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "notification_deliveries_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id"
  ON "notification_deliveries" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts');

CREATE TRIGGER "containers_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "trip_id"
  ON "containers" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts', 'trip_id', 'trips');

CREATE TRIGGER "container_charges_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "container_id"
  ON "container_charges" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('container_id', 'containers');

CREATE TRIGGER "hazmat_shipments_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "driver_id", "trip_id"
  ON "hazmat_shipments" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts', 'driver_id', 'drivers', 'trip_id', 'trips');

CREATE TRIGGER "rate_cards_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "service_type_id"
  ON "rate_cards" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('customer_account_id', 'customer_accounts', 'service_type_id', 'service_types');

CREATE TRIGGER "trip_billing_marks_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "trip_billing_marks" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "tracking_links_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "tracking_links" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "trip_status_positions_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "trip_event_id", "driver_id"
  ON "trip_status_positions" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips', 'trip_event_id', 'trip_events', 'driver_id', 'drivers');

CREATE TRIGGER "file_attachments_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "proof_id"
  ON "file_attachments" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips', 'proof_id', 'proofs_of_delivery');

CREATE TRIGGER "compliance_documents_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "file_attachment_id"
  ON "compliance_documents" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('file_attachment_id', 'file_attachments');

CREATE TRIGGER "driver_work_schedules_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "driver_id"
  ON "driver_work_schedules" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('driver_id', 'drivers');

CREATE TRIGGER "driver_availability_exceptions_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "driver_id"
  ON "driver_availability_exceptions" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('driver_id', 'drivers');

CREATE TRIGGER "driver_assignment_recommendations_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "driver_id"
  ON "driver_assignment_recommendations" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips', 'driver_id', 'drivers');

-- Lo ya guardado tiene que cumplirlo: reescribir `tenant_id` con su mismo valor pasa cada fila por el disparador.
UPDATE "customer_memberships" SET "tenant_id" = "tenant_id";
UPDATE "customer_contacts" SET "tenant_id" = "tenant_id";
UPDATE "service_requests" SET "tenant_id" = "tenant_id";
UPDATE "trip_events" SET "tenant_id" = "tenant_id";
UPDATE "trip_locations" SET "tenant_id" = "tenant_id";
UPDATE "trip_stops" SET "tenant_id" = "tenant_id";
UPDATE "trip_route_estimates" SET "tenant_id" = "tenant_id";
UPDATE "trip_stop_estimates" SET "tenant_id" = "tenant_id";
UPDATE "incidents" SET "tenant_id" = "tenant_id";
UPDATE "proofs_of_delivery" SET "tenant_id" = "tenant_id";
UPDATE "notification_deliveries" SET "tenant_id" = "tenant_id";
UPDATE "containers" SET "tenant_id" = "tenant_id";
UPDATE "container_charges" SET "tenant_id" = "tenant_id";
UPDATE "hazmat_shipments" SET "tenant_id" = "tenant_id";
UPDATE "rate_cards" SET "tenant_id" = "tenant_id";
UPDATE "trip_billing_marks" SET "tenant_id" = "tenant_id";
UPDATE "tracking_links" SET "tenant_id" = "tenant_id";
UPDATE "trip_status_positions" SET "tenant_id" = "tenant_id";
UPDATE "file_attachments" SET "tenant_id" = "tenant_id";
UPDATE "compliance_documents" SET "tenant_id" = "tenant_id";
UPDATE "driver_work_schedules" SET "tenant_id" = "tenant_id";
UPDATE "driver_availability_exceptions" SET "tenant_id" = "tenant_id";
UPDATE "driver_assignment_recommendations" SET "tenant_id" = "tenant_id";

CREATE INDEX "trip_events_trip_id_idx" ON "trip_events"("trip_id");
CREATE INDEX "trip_locations_trip_id_idx" ON "trip_locations"("trip_id");
CREATE INDEX "trip_stops_trip_id_idx" ON "trip_stops"("trip_id");
CREATE INDEX "documents_trip_id_idx" ON "documents"("trip_id");
CREATE INDEX "file_attachments_trip_id_idx" ON "file_attachments"("trip_id");
CREATE INDEX "incidents_trip_id_idx" ON "incidents"("trip_id");
CREATE INDEX "trip_assignments_trip_id_idx" ON "trip_assignments"("trip_id");
