import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Arreglos de la demostración (ADR-082) contra la base real: entrega con fotos capturadas y pie por defecto. */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
vi.mock("@/lib/server/signature-ink", () => ({ signatureHasInk: async () => true }));

import { submitProofAction } from "@/lib/server/actions";
import { idleActionResult } from "@/lib/server/action-result";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let otherBasics: TenantBasics;
let driver: Member;
let driverId = "";
let seq = 0;

const signature = `data:image/png;base64,${"A".repeat(400)}`;

function trip(tenantId: string, scope: TenantBasics, extra: Record<string, unknown> = {}) {
  const n = ++seq;
  return db.trip.create({
    data: {
      tenantId, customerAccountId: scope.customerId, serviceTypeId: scope.serviceTypeId, reference: `FX-${n}`,
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(Date.now() + n * 86_400_000), status: "EVIDENCE_PENDING", ...extra,
    },
  });
}

/** Una foto capturada tal como la deja la ruta de adjuntos: el archivo y su documento, aún sin prueba. */
async function photo(tenantId: string, tripId: string, overrides: { status?: "AVAILABLE" | "PENDING_SCAN"; rejectedAt?: Date; mimeType?: string } = {}) {
  const key = `tenants/fx/trips/${tripId}/evidence/${crypto.randomUUID()}.jpg`;
  const file = await db.fileAttachment.create({
    data: {
      tenantId, tripId, filename: "foto.jpg", mimeType: overrides.mimeType ?? "image/jpeg", sizeBytes: 10, bucket: "test",
      quarantineKey: key, objectKey: key, status: overrides.status ?? "AVAILABLE", rejectedAt: overrides.rejectedAt,
    },
  });
  await db.document.create({
    data: { tenantId, tripId, filename: "foto.jpg", mimeType: file.mimeType, sizeBytes: 10, bucket: "test", objectKey: key },
  });
  return { id: file.id, key };
}

function send(tripId: string, photoIds: string[]) {
  const data = new FormData();
  data.set("tripId", tripId);
  data.set("receiverName", "Ana Pérez");
  data.set("signatureData", signature);
  data.set("availablePhotoIds", photoIds.join(","));
  actAs(driver);
  return submitProofAction(tenant.slug, idleActionResult, data);
}

const statusOf = async (id: string) => (await db.trip.findUniqueOrThrow({ where: { id } })).status;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  other = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  otherBasics = await createBasics(db, other.id);
  driver = await createMember(db, tenant.id, "DRIVER");
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: driver.userId, code: "FX-C1", name: "Conductor", license: "L1" } })).id;
});

afterAll(async () => {
  currentSession.token = "";
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await destroyTestUsers(db, [driver.userId]);
  await db.$disconnect();
});

describe("entrega sin archivo en el formulario", () => {
  it("con una foto capturada ya liberada se envía y la foto queda en la prueba, interna", async () => {
    const target = await trip(tenant.id, basics, { driverId });
    const ready = await photo(tenant.id, target.id);

    expect(await send(target.id, [ready.id])).toMatchObject({ status: "success" });

    expect(await statusOf(target.id)).toBe("EVIDENCE_SUBMITTED");
    const proof = await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId: target.id } });
    const document = await db.document.findFirstOrThrow({ where: { tenantId: tenant.id, objectKey: ready.key } });
    expect(document).toMatchObject({ proofId: proof.id, visibility: "INTERNAL" });
  });

  it("sin foto, o con una pendiente, rechazada, que no es imagen o ajena, no se envía nada", async () => {
    const target = await trip(tenant.id, basics, { driverId });
    const sibling = await trip(tenant.id, basics, { driverId });
    const foreign = await trip(other.id, otherBasics);
    const unusable = [
      await photo(tenant.id, target.id, { status: "PENDING_SCAN" }),
      await photo(tenant.id, target.id, { rejectedAt: new Date() }),
      await photo(tenant.id, target.id, { mimeType: "application/pdf" }),
      await photo(tenant.id, sibling.id),
      await photo(other.id, foreign.id),
    ];

    for (const ids of [[], ...unusable.map((item) => [item.id])]) {
      expect(await send(target.id, ids)).toMatchObject({ status: "error" });
    }

    expect(await statusOf(target.id)).toBe("EVIDENCE_PENDING");
    expect(await db.proofOfDelivery.count({ where: { tripId: target.id } })).toBe(0);
  });
});

describe("pie por defecto con tilde", () => {
  const WRONG = "Tecnologia desarrollada por NCI Automation";
  const RIGHT = "Tecnología desarrollada por NCI Automation";

  it("la columna nace con tilde y la migración corrige solo el texto por defecto exacto", async () => {
    const own = await db.tenantBranding.create({ data: { tenantId: tenant.id, footerText: WRONG } });
    const custom = await db.tenantBranding.create({ data: { tenantId: other.id, footerText: `${WRONG} y Transportes X` } });

    const sql = readFileSync(resolve(__dirname, "../../prisma/migrations/20261225210000_footer_text_accent/migration.sql"), "utf8");
    await db.$executeRawUnsafe(sql.slice(sql.indexOf('UPDATE "tenant_branding"')).trim().replace(/;$/, ""));

    expect((await db.tenantBranding.findUniqueOrThrow({ where: { id: own.id } })).footerText).toBe(RIGHT);
    expect((await db.tenantBranding.findUniqueOrThrow({ where: { id: custom.id } })).footerText).toBe(`${WRONG} y Transportes X`);
    const [column] = await db.$queryRaw<{ column_default: string }[]>`
      SELECT column_default FROM information_schema.columns WHERE table_name = 'tenant_branding' AND column_name = 'footer_text'`;
    expect(column?.column_default).toContain(RIGHT);
  });
});
