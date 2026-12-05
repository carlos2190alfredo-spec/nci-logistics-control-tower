import { afterAll, describe, expect, it } from "vitest";
import { connectTestDb } from "./helpers/db";

/** El índice de viajes por (empresa, fecha programada) existe (ADR-051): la rentabilidad por periodo y los listados lo usan. */
const db = connectTestDb();

afterAll(async () => {
  await db.$disconnect();
});

describe("índice de viajes (BD real)", () => {
  it("existe un índice sobre (tenant_id, scheduled_at) en trips", async () => {
    const rows = await db.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'trips'`;
    expect(rows.some((r) => /\(tenant_id, scheduled_at\)/.test(r.indexdef))).toBe(true);
  });
});
