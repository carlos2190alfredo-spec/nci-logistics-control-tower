import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

vi.mock("@/lib/server/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { pdfText } from "@/lib/server/pdf-text";
import { generateProofOfDeliveryPdf } from "@/lib/server/pod-pdf";
import { findApprovedPods, regeneratePod, type PodStorage } from "@/lib/server/pod-regeneration";

/** Script de una vez para los comprobantes sin firma. El almacenamiento es un mapa en memoria. */
const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
let signature = "";
let damaged = "";

const files = new Map<string, Buffer>();
const storage: PodStorage = {
  read: async (key) => {
    const body = files.get(key);
    if (!body) throw new Error("no existe");
    return body;
  },
  write: async (key, body) => {
    files.set(key, body);
  },
};

// Una ventana que ningún otro dato de la base local ocupa.
const WINDOW = { from: new Date("2031-03-01T06:00:00Z"), to: new Date("2031-03-01T15:00:00Z") };
const INSIDE = new Date("2031-03-01T10:00:00Z");

async function approved(reference: string, options: { pdfSignature: string; storedSignature?: string; approvedAt?: Date }) {
  const approvedAt = options.approvedAt ?? INSIDE;
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference,
      origin: "Colón", destination: "Balboa", scheduledAt: INSIDE, status: "CLOSED", proofReady: true,
    },
  });
  const proof = await db.proofOfDelivery.create({
    data: {
      tenantId: tenant.id, tripId: trip.id, receiverName: "Ana", status: "APPROVED", approvedAt, deliveredAt: approvedAt,
      signatureSvg: options.storedSignature ?? signature,
    },
  });
  await db.tripEvent.createMany({
    data: [
      { tenantId: tenant.id, tripId: trip.id, toStatus: "DELIVERED", note: "antes de aprobar", visibleToCustomer: true, createdAt: new Date(approvedAt.getTime() - 60_000) },
      { tenantId: tenant.id, tripId: trip.id, toStatus: "CLOSED", note: "cierre posterior", visibleToCustomer: true, createdAt: new Date(approvedAt.getTime() + 60_000) },
    ],
  });
  const objectKey = `tenants/${tenant.slug}/trips/${reference}/pod/${reference}-pod.pdf`;
  const original = await generateProofOfDeliveryPdf({
    ...trip, tenant: { name: "Empresa", branding: null }, customerAccount: { name: "Cliente" }, serviceType: { name: "Carga" },
    proof: { ...proof, signatureSvg: options.pdfSignature }, documents: [], fileAttachments: [], events: [],
  } as never);
  files.set(objectKey, original);
  const document = await db.document.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, tripId: trip.id, proofId: proof.id, filename: `${reference}-pod.pdf`,
      mimeType: "application/pdf", sizeBytes: original.length, bucket: "x", objectKey, visibility: "CUSTOMER_VISIBLE",
    },
  });
  return { trip, objectKey, original, document };
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  const png = await sharp({ create: { width: 200, height: 80, channels: 3, background: "#10233b" } }).png({ compressionLevel: 0 }).toBuffer();
  signature = `data:image/png;base64,${png.toString("base64")}`;
  const broken = Buffer.from(png);
  broken.fill(0x37, broken.indexOf("IDAT") + 4, broken.indexOf("IDAT") + 200);
  damaged = `data:image/png;base64,${broken.toString("base64")}`;
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await db.$disconnect();
});

describe("regenerar comprobantes sin firma", () => {
  it("lista sin escribir, regenera solo los afectados y deja copia y auditoría", async () => {
    // Un PDF hecho con una firma dañada lleva el mismo aviso que los del fallo.
    const unsigned = await approved("PR-1", { pdfSignature: damaged });
    const fine = await approved("PR-2", { pdfSignature: signature });
    const outside = await approved("PR-3", { pdfSignature: damaged, approvedAt: new Date("2031-03-01T16:00:00Z") });
    const hopeless = await approved("PR-4", { pdfSignature: damaged, storedSignature: damaged });
    const before = new Map(files);

    const found = await findApprovedPods(db, storage, WINDOW);
    expect(Object.fromEntries(found.map((c) => [c.tripReference, c.verdict]))).toEqual({ "PR-1": "sin-firma", "PR-2": "correcto", "PR-4": "sin-firma" });
    expect(files).toEqual(before);

    const results = [];
    for (const candidate of found.filter((c) => c.verdict === "sin-firma")) results.push([candidate.tripReference, (await regeneratePod(db, storage, candidate)).status]);
    expect(Object.fromEntries(results)).toEqual({ "PR-1": "regenerado", "PR-4": "no-regenerable" });

    const fixed = pdfText(files.get(unsigned.objectKey)!);
    expect(fixed).toContain("Firma capturada digitalmente por Ana");
    expect(fixed).toContain("antes de aprobar");
    expect(fixed).not.toContain("cierre posterior");
    expect(files.get(unsigned.objectKey.replace(/\.pdf$/, ".sin-firma.pdf"))).toEqual(unsigned.original);
    expect((await db.document.findUniqueOrThrow({ where: { id: unsigned.document.id } })).sizeBytes).toBe(files.get(unsigned.objectKey)!.length);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "proof.pod.regenerate", entityId: unsigned.document.id } })).toBe(1);
    for (const untouched of [fine, outside, hopeless]) expect(files.get(untouched.objectKey)).toEqual(untouched.original);

    const again = await findApprovedPods(db, storage, WINDOW);
    expect(again.filter((c) => c.verdict === "sin-firma").map((c) => c.tripReference)).toEqual(["PR-4"]);
  });
});
