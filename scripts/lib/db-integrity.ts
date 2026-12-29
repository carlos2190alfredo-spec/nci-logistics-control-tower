/**
 * Consultas de solo lectura sobre la integridad de la base (ADR-067).
 * `precheckData`: filas que impedirían aplicar las restricciones (correr ANTES de migrar).
 * `checkExposure`: tablas sin RLS y privilegios de la Data API (correr DESPUÉS de migrar).
 */
type Queryable = { $queryRawUnsafe<T = unknown>(query: string): Promise<T> };

export type Finding = { check: string; rows: number };

const crossTenant = (child: string, column: string, parent: string) => ({
  check: `${child}.${column} de otra empresa`,
  column: `${child}.${column}`,
  sql: `SELECT count(*)::int AS rows FROM "${child}" c JOIN "${parent}" p ON p.id = c."${column}" WHERE p.tenant_id <> c.tenant_id`,
});

const negative = (table: string, columns: string[]) => ({
  check: `${table}: importes negativos`,
  sql: `SELECT count(*)::int AS rows FROM "${table}" WHERE ${columns.map((column) => `"${column}" < 0`).join(" OR ")}`,
});

/** Columna → tabla de la misma empresa a la que apunta. */
export const LINK_PARENTS = {
  customer_account_id: "customer_accounts",
  service_request_id: "service_requests",
  service_type_id: "service_types",
  vehicle_id: "vehicles",
  equipment_id: "equipment",
  driver_id: "drivers",
  trip_id: "trips",
  proof_id: "proofs_of_delivery",
  stop_id: "trip_stops",
  container_id: "containers",
  trip_event_id: "trip_events",
  file_attachment_id: "file_attachments",
  hazmat_shipment_id: "hazmat_shipments",
} as const;

/**
 * Toda referencia entre tablas de una empresa. Cada una tiene un disparador `nci_same_tenant` (ADR-067);
 * `tests/db/schema-hardening.db.test.ts` falla si una columna nueva no está aquí o no tiene el suyo.
 */
export const TENANT_LINKS: Record<string, (keyof typeof LINK_PARENTS)[]> = {
  trips: ["customer_account_id", "service_request_id", "service_type_id", "vehicle_id", "equipment_id", "driver_id"],
  trip_assignments: ["trip_id", "vehicle_id", "equipment_id", "driver_id"],
  trip_financial_entries: ["trip_id"],
  documents: ["customer_account_id", "trip_id", "proof_id"],
  customer_memberships: ["customer_account_id"],
  customer_contacts: ["customer_account_id"],
  service_requests: ["customer_account_id", "service_type_id"],
  trip_events: ["trip_id"],
  trip_locations: ["trip_id"],
  trip_stops: ["trip_id"],
  trip_route_estimates: ["trip_id"],
  trip_stop_estimates: ["trip_id", "stop_id"],
  incidents: ["customer_account_id", "trip_id"],
  proofs_of_delivery: ["trip_id"],
  notification_deliveries: ["customer_account_id"],
  containers: ["customer_account_id", "trip_id"],
  container_charges: ["container_id"],
  hazmat_shipments: ["customer_account_id", "driver_id", "trip_id"],
  rate_cards: ["customer_account_id", "service_type_id"],
  trip_billing_marks: ["trip_id"],
  tracking_links: ["trip_id"],
  trip_status_positions: ["trip_id", "trip_event_id", "driver_id"],
  trip_live_positions: ["trip_id", "driver_id"],
  file_attachments: ["trip_id", "proof_id", "container_id", "hazmat_shipment_id"],
  compliance_documents: ["file_attachment_id"],
  driver_work_schedules: ["driver_id"],
  driver_availability_exceptions: ["driver_id"],
  driver_assignment_recommendations: ["trip_id", "driver_id"],
};

const UNIT_STATUSES = ["AVAILABLE", "OUT_OF_SERVICE", "INACTIVE"];
const DRIVER_STATUSES = ["AVAILABLE", "ON_TRIP", "OFF_DUTY", "INACTIVE"];
const unknownStatus = (table: string, known = UNIT_STATUSES) => ({
  check: `${table}: estado desconocido`,
  sql: `SELECT count(*)::int AS rows FROM "${table}" WHERE status NOT IN (${known.map((status) => `'${status}'`).join(", ")})`,
});

/** `column`: la comprobación solo tiene sentido si esa columna ya existe. */
export const DATA_CHECKS: { check: string; sql: string; column?: string }[] = [
  {
    check: "conductores: cuenta repetida en la empresa (grupos)",
    sql: `SELECT count(*)::int AS rows FROM (SELECT 1 FROM drivers WHERE user_id IS NOT NULL GROUP BY tenant_id, user_id HAVING count(*) > 1) d`,
  },
  {
    check: "membresías: más de un rol por persona y empresa (grupos)",
    sql: `SELECT count(*)::int AS rows FROM (SELECT 1 FROM tenant_memberships GROUP BY tenant_id, user_id HAVING count(*) > 1) d`,
  },
  ...Object.entries(TENANT_LINKS).flatMap(([child, columns]) =>
    columns.map((column) => crossTenant(child, column, LINK_PARENTS[column])),
  ),
  unknownStatus("vehicles"),
  unknownStatus("equipment"),
  unknownStatus("drivers", DRIVER_STATUSES),
  negative("trip_financial_entries", ["amount"]),
  negative("rate_cards", ["amount_minor"]),
  negative("maintenance_orders", ["cost"]),
  negative("container_charges", ["rate_per_day", "projected_amount", "actual_amount"]),
];

export async function precheckData(db: Queryable): Promise<Finding[]> {
  // Antes de migrar, una columna que la migración pendiente va a crear todavía no existe: no tiene filas que revisar.
  const columns = await db.$queryRawUnsafe<{ link: string }[]>(
    "SELECT table_name || '.' || column_name AS link FROM information_schema.columns WHERE table_schema = 'public'",
  );
  const present = new Set(columns.map((row) => row.link));
  const findings: Finding[] = [];
  for (const { check, sql, column } of DATA_CHECKS) {
    if (column && !present.has(column)) continue;
    const [result] = await db.$queryRawUnsafe<{ rows: number }[]>(sql);
    findings.push({ check, rows: result.rows });
  }
  return findings;
}

export async function checkExposure(db: Queryable): Promise<{ tablesWithoutRls: string[]; dataApiGrants: number }> {
  const open = await db.$queryRawUnsafe<{ tablename: string }[]>(
    "SELECT tablename::text FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity ORDER BY 1",
  );
  const [grants] = await db.$queryRawUnsafe<{ rows: number }[]>(
    "SELECT count(*)::int AS rows FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')",
  );
  return { tablesWithoutRls: open.map((row) => row.tablename), dataApiGrants: grants.rows };
}
