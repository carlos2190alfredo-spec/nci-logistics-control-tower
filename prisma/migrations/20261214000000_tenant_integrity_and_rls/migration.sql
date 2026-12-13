-- Lote 8 (ADR-067): la base defiende lo que hasta ahora solo cuidaba el código. No borra ni modifica filas.
-- Antes de aplicarla sobre datos reales: `pnpm db:precheck` (solo lectura). Si hay duplicados o filas cruzadas entre
-- empresas, la migración falla entera y no cambia nada.

-- DB-07: una cuenta en una sola ficha de conductor y un solo rol por empresa. En PostgreSQL varios NULL no chocan:
-- las fichas sin cuenta quedan igual.
DROP INDEX IF EXISTS "drivers_tenant_id_user_id_idx";
CREATE UNIQUE INDEX "drivers_tenant_id_user_id_key" ON "drivers"("tenant_id", "user_id");
CREATE UNIQUE INDEX "tenant_memberships_tenant_id_user_id_key" ON "tenant_memberships"("tenant_id", "user_id");

-- DB-08: ninguna fila puede apuntar a otra empresa. Disparador y no clave foránea compuesta: Prisma no sabe declarar
-- la segunda sin reescribir las relaciones y la borraría en la siguiente migración. Los argumentos van en pares
-- (columna, tabla padre).
CREATE FUNCTION "nci_same_tenant"() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  referenced uuid;
  foreign_row boolean;
BEGIN
  FOR i IN 0 .. TG_NARGS / 2 - 1 LOOP
    referenced := (pg_catalog.to_jsonb(NEW) ->> TG_ARGV[i * 2])::uuid;
    CONTINUE WHEN referenced IS NULL;
    EXECUTE pg_catalog.format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1 AND tenant_id <> $2)', TG_ARGV[i * 2 + 1])
      INTO foreign_row USING referenced, NEW.tenant_id;
    IF foreign_row THEN
      RAISE EXCEPTION 'La fila de % apunta a % de otra empresa', TG_TABLE_NAME, TG_ARGV[i * 2] USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trips_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "service_request_id", "service_type_id", "vehicle_id", "equipment_id", "driver_id"
  ON "trips" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"(
    'customer_account_id', 'customer_accounts', 'service_request_id', 'service_requests', 'service_type_id', 'service_types',
    'vehicle_id', 'vehicles', 'equipment_id', 'equipment', 'driver_id', 'drivers');

CREATE TRIGGER "trip_assignments_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id", "vehicle_id", "equipment_id", "driver_id"
  ON "trip_assignments" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"(
    'trip_id', 'trips', 'vehicle_id', 'vehicles', 'equipment_id', 'equipment', 'driver_id', 'drivers');

CREATE TRIGGER "trip_financial_entries_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "trip_id"
  ON "trip_financial_entries" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"('trip_id', 'trips');

CREATE TRIGGER "documents_same_tenant"
  BEFORE INSERT OR UPDATE OF "tenant_id", "customer_account_id", "trip_id", "proof_id"
  ON "documents" FOR EACH ROW EXECUTE FUNCTION "nci_same_tenant"(
    'customer_account_id', 'customer_accounts', 'trip_id', 'trips', 'proof_id', 'proofs_of_delivery');

-- Lo que ya esté guardado tiene que cumplirlo: reescribir `tenant_id` con su mismo valor pasa cada fila por el
-- disparador sin cambiar nada.
UPDATE "trips" SET "tenant_id" = "tenant_id";
UPDATE "trip_assignments" SET "tenant_id" = "tenant_id";
UPDATE "trip_financial_entries" SET "tenant_id" = "tenant_id";
UPDATE "documents" SET "tenant_id" = "tenant_id";

-- DB-08: importes nunca negativos.
ALTER TABLE "trip_financial_entries" ADD CONSTRAINT "trip_financial_entries_amount_not_negative" CHECK ("amount" >= 0);
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_amount_not_negative" CHECK ("amount_minor" >= 0);
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_cost_not_negative" CHECK ("cost" >= 0);
ALTER TABLE "container_charges" ADD CONSTRAINT "container_charges_amounts_not_negative"
  CHECK ("rate_per_day" >= 0 AND "projected_amount" >= 0 AND "actual_amount" >= 0);

-- DB-09: RLS en todas las tablas existentes, sin políticas (nadie por la Data API; la aplicación conecta como dueña).
-- Cada migración que cree una tabla debe activarlo; `tests/db/schema-hardening.db.test.ts` falla si no.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', item.tablename);
  END LOOP;
END;
$$;
