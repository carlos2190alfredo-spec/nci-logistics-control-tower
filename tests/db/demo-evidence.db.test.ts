import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Evidencia ficticia del seed: la foto queda liberada por la misma canalización que una subida real (cuarentena,
 * revisión, publicación en el almacén), siempre dentro de su empresa, y repetir la siembra no duplica nada.
 * Almacén real; no se simula.
 */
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
vi.mock("@/lib/server/tracking-notify", () => ({ notifyTrackingMilestone: vi.fn() }));

import { ensureDemoDeliveryEvidence, keepsDemoTripStatus } from "../../scripts/lib/demo-evidence";
import { approveProofAction } from "@/lib/server/actions";
import { idleActionResult } from "@/lib/server/action-result";
import { getAntivirusProvider, setAntivirusProvider } from "@/lib/server/antivirus";
import { CDR_RELEASE_DETAIL, processUploadThroughPipeline } from "@/lib/server/file-pipeline";
import { pdfText } from "@/lib/server/pdf-text";
import { getStorageBucket, getStorageClient } from "@/lib/server/storage";

const db = connectTestDb();
const OLD_SIGNATURE = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 9"/></svg>';
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let otherBasics: TenantBasics;
const members = {} as Record<"owner" | "driver", Member>;
let seq = 0;

async function delivery(status: "EVIDENCE_SUBMITTED" | "CLOSED", target = tenant, scope = basics) {
  const n = ++seq;
  const trip = await db.trip.create({
    data: {
      tenantId: target.id, customerAccountId: scope.customerId, serviceTypeId: scope.serviceTypeId, reference: `DEV-${n}`,
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(), status, proofReady: status === "CLOSED",
    },
  });
  await db.proofOfDelivery.create({
    data: {
      tenantId: target.id, tripId: trip.id, receiverName: "Receptor Demo", signatureSvg: OLD_SIGNATURE,
      status: status === "CLOSED" ? "APPROVED" : "SUBMITTED", approvedAt: status === "CLOSED" ? new Date() : null,
    },
  });
  return trip;
}

const rows = async (tripId: string) => ({
  attachments: await db.fileAttachment.findMany({ where: { tripId }, include: { scanEvents: true }, orderBy: { createdAt: "asc" } }),
  documents: await db.document.findMany({ where: { tripId }, orderBy: { createdAt: "asc" } }),
  proof: await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId } }),
});

async function stored(objectKey: string) {
  const response = await getStorageClient().send(new GetObjectCommand({ Bucket: getStorageBucket(), Key: objectKey }));
  return Buffer.from(await response.Body!.transformToByteArray());
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  other = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  otherBasics = await createBasics(db, other.id);
  members.owner = await createMember(db, tenant.id, "TENANT_OWNER");
  members.driver = await createMember(db, tenant.id, "DRIVER");
});

afterAll(async () => {
  currentSession.token = "";
  for (const target of [tenant, other]) {
    await db.document.deleteMany({ where: { tenantId: target.id } });
    await db.fileAttachment.deleteMany({ where: { tenantId: target.id } });
    await destroyTestTenant(db, target.id);
  }
  await destroyTestUsers(db, Object.values(members).map((member) => member.userId));
  await db.$disconnect();
});

describe("evidencia ficticia de la demostración", () => {
  it("la entrega pendiente queda con foto liberada, firma PNG y se puede aprobar", async () => {
    const trip = await delivery("EVIDENCE_SUBMITTED");
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });

    const { attachments, documents, proof } = await rows(trip.id);
    expect(proof.signatureSvg).toMatch(/^data:image\/png;base64,/);
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({ tenantId: tenant.id, proofId: proof.id, status: "AVAILABLE", uploadedById: members.driver.userId });
    expect(attachments[0].scanEvents).toHaveLength(1);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ tenantId: tenant.id, proofId: proof.id, visibility: "INTERNAL", objectKey: attachments[0].objectKey });
    expect(documents[0].objectKey.startsWith(`tenants/${tenant.slug}/`)).toBe(true);
    expect((await stored(documents[0].objectKey)).length).toBe(documents[0].sizeBytes);

    actAs(members.owner);
    const data = new FormData();
    data.set("tripId", trip.id);
    expect(await approveProofAction(tenant.slug, idleActionResult, data)).toMatchObject({ status: "success" });
    const pod = (await db.document.findMany({ where: { tripId: trip.id, mimeType: "application/pdf" } }))[0];
    expect(pdfText(await stored(pod.objectKey))).toContain("Firma capturada digitalmente por Receptor Demo");
  });

  it("repetir la siembra no duplica ni deshace una aprobación", async () => {
    const trip = await delivery("EVIDENCE_SUBMITTED");
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
    const first = await rows(trip.id);
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
    expect(await rows(trip.id)).toEqual(first);
  });

  it("el viaje cerrado queda con la foto publicada y un solo PDF firmado", async () => {
    const trip = await delivery("CLOSED");
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
    const first = await rows(trip.id);
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
    expect(await rows(trip.id)).toEqual(first);

    expect(first.documents.map((d) => d.visibility)).toEqual(["CUSTOMER_VISIBLE", "CUSTOMER_VISIBLE"]);
    const pod = first.documents.find((d) => d.mimeType === "application/pdf")!;
    expect(pod.objectKey).toBe(`tenants/${tenant.slug}/trips/${trip.reference}/pod/${trip.reference}-pod.pdf`);
    expect(pdfText(await stored(pod.objectKey))).toContain("Firma capturada digitalmente por Receptor Demo");
  });

  it("si el almacén perdió el archivo, volver a sembrar lo repone sin duplicar filas", async () => {
    const trip = await delivery("EVIDENCE_SUBMITTED");
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
    const [document] = (await rows(trip.id)).documents;
    await getStorageClient().send(new DeleteObjectCommand({ Bucket: getStorageBucket(), Key: document.objectKey }));

    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
    const after = await rows(trip.id);
    expect(after.documents).toHaveLength(1);
    expect(after.attachments).toHaveLength(1);
    expect((await stored(after.documents[0].objectKey)).length).toBeGreaterThan(0);
  });

  it("con el id de otra empresa no escribe nada", async () => {
    const foreign = await delivery("EVIDENCE_SUBMITTED", other, otherBasics);
    await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: foreign.id });
    const { attachments, documents, proof } = await rows(foreign.id);
    expect([attachments, documents, proof.signatureSvg]).toEqual([[], [], OLD_SIGNATURE]);
  });

  it("sin antivirus libera su propia imagen por reconstrucción, sin encender el interruptor para lo demás", async () => {
    const real = getAntivirusProvider();
    vi.stubEnv("IMAGE_CDR_RELEASE_WITHOUT_AV", "");
    setAntivirusProvider({ ping: async () => false, scan: async () => ({ verdict: "ERROR", detail: "caído" }) });
    try {
      const trip = await delivery("EVIDENCE_SUBMITTED");
      await ensureDemoDeliveryEvidence(db, { tenantId: tenant.id, tripId: trip.id });
      const { attachments } = await rows(trip.id);
      expect(attachments[0]).toMatchObject({ status: "AVAILABLE", scanDetail: CDR_RELEASE_DETAIL });

      const upload = await processUploadThroughPipeline({
        tenantId: tenant.id, tripId: trip.id, filename: "otra.jpg", mimeType: "image/jpeg",
        buffer: await stored(attachments[0].objectKey!), targetKey: `tenants/${tenant.slug}/trips/${trip.reference}/evidence/otra.jpg`,
      });
      expect(upload).toMatchObject({ verdict: "PENDING", objectKey: null });
    } finally {
      setAntivirusProvider(real);
      vi.unstubAllEnvs();
    }
  });
});

describe("re-sembrar y las entregas hechas por una persona", () => {
  const keeps = (reference: string, seedStatus: Parameters<typeof keepsDemoTripStatus>[1]["seedStatus"], tenantId = tenant.id) =>
    keepsDemoTripStatus(db, { tenantId, reference, seedStatus });

  it("no devuelve a su estado inicial un viaje en el que alguien registró una entrega", async () => {
    const trip = await delivery("EVIDENCE_SUBMITTED");
    expect(await keeps(trip.reference, "ARRIVED_AT_DESTINATION")).toBe(true);

    await db.proofOfDelivery.update({ where: { tripId: trip.id }, data: { status: "REJECTED" } });
    expect(await keeps(trip.reference, "ARRIVED_AT_DESTINATION")).toBe(true);
  });

  it("la entrega pendiente del propio seed vuelve a «Evidencia enviada», y una ya revisada no", async () => {
    const trip = await delivery("EVIDENCE_SUBMITTED");
    expect(await keeps(trip.reference, "EVIDENCE_SUBMITTED")).toBe(false);

    await db.proofOfDelivery.update({ where: { tripId: trip.id }, data: { status: "APPROVED", approvedAt: new Date() } });
    expect(await keeps(trip.reference, "EVIDENCE_SUBMITTED")).toBe(true);
  });

  it("los viajes cerrados del seed y los que no tienen entrega vuelven a su estado inicial", async () => {
    const closed = await delivery("CLOSED");
    expect(await keeps(closed.reference, "CLOSED")).toBe(false);
    expect(await keeps("DEV-SIN-ENTREGA", "ARRIVED_AT_DESTINATION")).toBe(false);
  });

  it("no mira las entregas de otra empresa", async () => {
    const foreign = await delivery("EVIDENCE_SUBMITTED", other, otherBasics);
    expect(await keeps(foreign.reference, "ARRIVED_AT_DESTINATION")).toBe(false);
    expect(await keeps(foreign.reference, "ARRIVED_AT_DESTINATION", other.id)).toBe(true);
  });
});
