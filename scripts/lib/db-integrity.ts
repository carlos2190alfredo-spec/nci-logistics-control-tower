/**
 * Consultas de solo lectura sobre la integridad de la base (ADR-067).
 * `precheckData`: filas que impedirían aplicar las restricciones (correr ANTES de migrar).
 * `checkExposure`: tablas sin RLS y privilegios de la Data API (correr DESPUÉS de migrar).
 */
type Queryable = { $queryRawUnsafe<T = unknown>(query: string): Promise<T> };

export type Finding = { check: string; rows: number };

const crossTenant = (child: string, column: string, parent: string) => ({
  check: `${child}.${column} de otra empresa`,
  sql: `SELECT count(*)::int AS rows FROM "${child}" c JOIN "${parent}" p ON p.id = c."${column}" WHERE p.tenant_id <> c.tenant_id`,
});

const negative = (table: string, columns: string[]) => ({
  check: `${table}: importes negativos`,
  sql: `SELECT count(*)::int AS rows FROM "${table}" WHERE ${columns.map((column) => `"${column}" < 0`).join(" OR ")}`,
});

export const DATA_CHECKS = [
  {
    check: "conductores: cuenta repetida en la empresa (grupos)",
    sql: `SELECT count(*)::int AS rows FROM (SELECT 1 FROM drivers WHERE user_id IS NOT NULL GROUP BY tenant_id, user_id HAVING count(*) > 1) d`,
  },
  {
    check: "membresías: más de un rol por persona y empresa (grupos)",
    sql: `SELECT count(*)::int AS rows FROM (SELECT 1 FROM tenant_memberships GROUP BY tenant_id, user_id HAVING count(*) > 1) d`,
  },
  crossTenant("trips", "customer_account_id", "customer_accounts"),
  crossTenant("trips", "service_request_id", "service_requests"),
  crossTenant("trips", "service_type_id", "service_types"),
  crossTenant("trips", "vehicle_id", "vehicles"),
  crossTenant("trips", "equipment_id", "equipment"),
  crossTenant("trips", "driver_id", "drivers"),
  crossTenant("trip_assignments", "trip_id", "trips"),
  crossTenant("trip_assignments", "vehicle_id", "vehicles"),
  crossTenant("trip_assignments", "equipment_id", "equipment"),
  crossTenant("trip_assignments", "driver_id", "drivers"),
  crossTenant("trip_financial_entries", "trip_id", "trips"),
  crossTenant("documents", "customer_account_id", "customer_accounts"),
  crossTenant("documents", "trip_id", "trips"),
  crossTenant("documents", "proof_id", "proofs_of_delivery"),
  negative("trip_financial_entries", ["amount"]),
  negative("rate_cards", ["amount_minor"]),
  negative("maintenance_orders", ["cost"]),
  negative("container_charges", ["rate_per_day", "projected_amount", "actual_amount"]),
] as const;

export async function precheckData(db: Queryable): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const { check, sql } of DATA_CHECKS) {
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
