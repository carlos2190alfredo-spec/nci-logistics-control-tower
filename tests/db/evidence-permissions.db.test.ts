import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Pendientes del lote 3 de la auditoría (AUTZ-01/02/03, CR-03, DB-11): quién publica incidencias, quién registra
 * evidencia, cómo se llega a «Unidad asignada» y las carreras entre reenviar y aprobar. Guardas de sesión reales.
 */
const hooks = vi.hoisted(() => ({ duringEvidenceUpload: null as null | (() => Promise<void>), duringPodUpload: null as null | (() => Promise<void>) }));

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
vi.mock("@/lib/server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/storage")>()),
  validateUploadedFile: async () => ({ filename: "foto.pdf", buffer: Buffer.from("x"), mimeType: "application/pdf" }),
  uploadBuffer: async () => {
    await hooks.duringPodUpload?.();
  },
}));
vi.mock("@/lib/server/file-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/file-pipeline")>()),
  processUploadThroughPipeline: async () => {
    await hooks.duringEvidenceUpload?.();
    return { verdict: "PENDING", objectKey: null, sizeBytes: 1, fileAttachmentId: null };
  },
}));
vi.mock("@/lib/server/signature-ink", () => ({ signatureHasInk: async () => true }));

import { approveProofAction, assignTripAction, rejectProofAction, reportIncidentAction, submitProofAction, transitionTripAction } from "@/lib/server/actions";
import { idleActionResult } from "@/lib/server/action-result";
import { publishPromotedDocument } from "@/lib/server/cron-maintenance";
import { followUpIncidentAction } from "@/lib/server/incident-actions";
import { processSyncActionBatch } from "@/lib/server/sync-actions/processor";

const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const members = {} as Record<"owner" | "dispatcher" | "safety" | "admin" | "operations" | "driver" | "otherDriver", Member>;
let driverId = "";
let otherDriverId = "";
let vehicleId = "";
let seq = 0;

const form = (values: Record<string, string | Blob>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const signature = `data:image/png;base64,${"A".repeat(400)}`;

function trip(status: string, extra: Record<string, unknown> = {}) {
  const n = ++seq;
  return db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: `EP-${n}`,
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(Date.now() + n * 86_400_000), status: status as never, ...extra,
    },
  });
}

const evidenceForm = (tripId: string, receiverName = "Ana Pérez") =>
  form({ tripId, receiverName, signatureData: signature, evidenceFile: new File(["x"], "foto.pdf", { type: "application/pdf" }) });

const syncIncident = (member: Member, role: "DRIVER" | "SAFETY_MANAGER", tripId: string) =>
  processSyncActionBatch(
    { userId: member.userId, userName: "x", tenantId: tenant.id, tenantSlug: tenant.slug, role },
    [{ schemaVersion: 1, idempotencyKey: crypto.randomUUID(), clientQueuedAt: new Date().toISOString(), localSequence: 0, tenantSlug: tenant.slug, actionId: "incident.report", formData: { tripId, category: "Retraso", customerMessage: "texto" } }],
  );

const redirected = (promise: Promise<unknown>) => promise.then(() => "sin redirección", (error: Error) => error.message);

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  members.owner = await createMember(db, tenant.id, "TENANT_OWNER");
  members.dispatcher = await createMember(db, tenant.id, "DISPATCHER");
  members.safety = await createMember(db, tenant.id, "SAFETY_MANAGER");
  members.admin = await createMember(db, tenant.id, "TENANT_ADMIN");
  members.operations = await createMember(db, tenant.id, "OPERATIONS_MANAGER");
  members.driver = await createMember(db, tenant.id, "DRIVER");
  members.otherDriver = await createMember(db, tenant.id, "DRIVER");
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: members.driver.userId, code: "EP-C1", name: "Conductor", license: "L1" } })).id;
  otherDriverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: members.otherDriver.userId, code: "EP-C2", name: "Otro", license: "L2" } })).id;
  vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "EP-V1", plate: "EP-P1", type: "CAMION" } })).id;
});

afterAll(async () => {
  currentSession.token = "";
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, Object.values(members).map((member) => member.userId));
  await db.$disconnect();
});

describe("incidencias (AUTZ-01)", () => {
  it("un conductor no publica sobre un viaje ajeno ni cerrado, por ninguno de los dos caminos", async () => {
    const foreign = await trip("IN_TRANSIT", { driverId: otherDriverId });
    const closed = await trip("CLOSED", { driverId });
    actAs(members.driver);
    for (const target of [foreign, closed]) {
      // El formulario contesta con el mensaje de «no existe» (ADR-069), sin registrar nada.
      expect(await reportIncidentAction(tenant.slug, idleActionResult, form({ tripId: target.id, customerMessage: "texto" }))).toMatchObject({ status: "error" });
      const [result] = await syncIncident(members.driver, "DRIVER", target.id);
      expect(result.status).toBe("REJECTED");
    }
    expect(await db.incident.count({ where: { tripId: { in: [foreign.id, closed.id] } } })).toBe(0);
  });

  it("seguridad registra por los dos caminos, pero no hace el seguimiento", async () => {
    const target = await trip("IN_TRANSIT", { driverId });
    actAs(members.safety);
    await redirected(reportIncidentAction(tenant.slug, idleActionResult, form({ tripId: target.id, internalDescription: "casi accidente" })));
    const [result] = await syncIncident(members.safety, "SAFETY_MANAGER", target.id);
    expect(result.status).toBe("ACCEPTED");
    const incidents = await db.incident.findMany({ where: { tripId: target.id } });
    expect(incidents).toHaveLength(2);

    const followUp = form({ incidentId: incidents[0]!.id, status: "RESOLVED", note: "cerrada por seguridad" });
    await redirected(followUpIncidentAction(tenant.slug, idleActionResult, followUp));
    expect((await db.incident.findUniqueOrThrow({ where: { id: incidents[0]!.id } })).status).toBe(incidents[0]!.status);
  });

  it("seguridad no registra sobre un viaje de otra empresa", async () => {
    const other = await createTestTenant(db);
    try {
      const otherBasics = await createBasics(db, other.id);
      const foreign = await db.trip.create({
        data: {
          tenantId: other.id, customerAccountId: otherBasics.customerId, serviceTypeId: otherBasics.serviceTypeId, reference: "EP-X1",
          origin: "Colón", destination: "Balboa", scheduledAt: new Date(), status: "IN_TRANSIT",
        },
      });
      actAs(members.safety);
      expect(await reportIncidentAction(tenant.slug, idleActionResult, form({ tripId: foreign.id, customerMessage: "texto" }))).toMatchObject({ status: "error" });
      const [result] = await syncIncident(members.safety, "SAFETY_MANAGER", foreign.id);
      expect(result.status).toBe("REJECTED");
      expect(await db.incident.count({ where: { tripId: foreign.id } })).toBe(0);
    } finally {
      await destroyTestTenant(db, other.id);
    }
  });

  it("el despachador y el conductor del viaje sí registran", async () => {
    const target = await trip("IN_TRANSIT", { driverId });
    actAs(members.dispatcher);
    await redirected(reportIncidentAction(tenant.slug, idleActionResult, form({ tripId: target.id, customerMessage: "desvío" })));
    const [result] = await syncIncident(members.driver, "DRIVER", target.id);
    expect(result.status).toBe("ACCEPTED");
    expect(await db.incident.count({ where: { tripId: target.id } })).toBe(2);
  });
});

describe("registrar evidencia (AUTZ-02)", () => {
  it("seguridad, el administrador y el gerente de operaciones no registran ni sobrescriben la evidencia", async () => {
    const target = await trip("EVIDENCE_SUBMITTED", { driverId });
    await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: target.id, receiverName: "Original", signatureSvg: signature } });
    for (const member of [members.safety, members.admin, members.operations]) {
      actAs(member);
      await redirected(submitProofAction(tenant.slug, idleActionResult, evidenceForm(target.id, "Suplantado")));
    }
    expect((await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId: target.id } })).receiverName).toBe("Original");
  });

  it("al sobrescribir, la auditoría guarda lo que había y no copia la firma", async () => {
    const target = await trip("EVIDENCE_SUBMITTED", { driverId });
    const proof = await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: target.id, receiverName: "Primero", signatureSvg: signature } });
    actAs(members.driver);
    expect(await submitProofAction(tenant.slug, idleActionResult, evidenceForm(target.id, "Segundo"))).toMatchObject({ status: "success" });
    const log = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "proof.submit", entityId: proof.id }, orderBy: { createdAt: "desc" } });
    expect(log.before).toMatchObject({ receiverName: "Primero" });
    expect(JSON.stringify([log.before, log.after])).not.toContain("base64");
  });
});

describe("relevo mientras sube la evidencia (ADR-072)", () => {
  it("el envío del conductor relevado no mueve el viaje", async () => {
    const target = await trip("IN_TRANSIT", { driverId, vehicleId });
    await db.trip.update({ where: { id: target.id }, data: { status: "EVIDENCE_PENDING" } });
    actAs(members.driver);
    hooks.duringEvidenceUpload = async () => {
      await db.trip.update({ where: { id: target.id }, data: { driverId: otherDriverId } });
    };
    expect(await submitProofAction(tenant.slug, idleActionResult, evidenceForm(target.id))).toMatchObject({ status: "error" });
    hooks.duringEvidenceUpload = null;
    expect((await db.trip.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("EVIDENCE_PENDING");
  });
});

describe("«Unidad asignada» (AUTZ-03)", () => {
  it("«Avanzar» no la alcanza: hace falta asignar", async () => {
    const target = await trip("SCHEDULED");
    actAs(members.dispatcher);
    const result = await transitionTripAction(tenant.slug, idleActionResult, form({ tripId: target.id, nextStatus: "ASSIGNED" }));
    expect(result).toMatchObject({ status: "error" });
    expect(result.status === "error" && result.message).toContain("Asignar");
    expect((await db.trip.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("SCHEDULED");
  });
});

describe("archivo rechazado que sale tarde de cuarentena (CR-03)", () => {
  it("su documento no vuelve a ligarse a la prueba", async () => {
    const target = await trip("EVIDENCE_SUBMITTED", { driverId, vehicleId });
    const proof = await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: target.id, receiverName: "Ana", signatureSvg: signature } });
    const attachment = await db.fileAttachment.create({
      data: { tenantId: tenant.id, tripId: target.id, proofId: proof.id, filename: "a.pdf", mimeType: "application/pdf", sizeBytes: 1, bucket: "b", quarantineKey: "q/a.pdf", status: "QUARANTINE", uploadedById: members.driver.userId },
    });
    actAs(members.owner);
    expect(await rejectProofAction(tenant.slug, idleActionResult, form({ tripId: target.id, reason: "Foto de otro cliente" }))).toMatchObject({ status: "success" });
    const objectKey = `tenants/${tenant.slug}/trips/${target.reference}/evidence/tarde.pdf`;
    await publishPromotedDocument(attachment.id, objectKey);
    expect((await db.document.findFirstOrThrow({ where: { tenantId: tenant.id, objectKey } })).proofId).toBeNull();
  });
});

describe("reenviar y aprobar a la vez (DB-11)", () => {
  it("si la aprobación llega durante el reenvío, la prueba sigue aprobada y el viaje no queda atascado", async () => {
    const target = await trip("EVIDENCE_SUBMITTED", { driverId });
    const proof = await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: target.id, receiverName: "Revisado", signatureSvg: signature } });
    hooks.duringEvidenceUpload = async () => {
      await db.proofOfDelivery.update({ where: { id: proof.id }, data: { status: "APPROVED", approvedAt: new Date() } });
      await db.trip.update({ where: { id: target.id }, data: { status: "EVIDENCE_APPROVED" } });
    };
    actAs(members.driver);
    const result = await submitProofAction(tenant.slug, idleActionResult, evidenceForm(target.id, "Tardío"));
    hooks.duringEvidenceUpload = null;
    expect(result).toMatchObject({ status: "error" });
    expect((await db.proofOfDelivery.findUniqueOrThrow({ where: { id: proof.id } })).status).toBe("APPROVED");
    expect((await db.trip.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("EVIDENCE_APPROVED");
  });

  it("si los datos cambian mientras se genera el POD, no se aprueba lo que nadie revisó", async () => {
    const target = await trip("EVIDENCE_SUBMITTED", { driverId });
    const proof = await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: target.id, receiverName: "Revisado", signatureSvg: signature } });
    // Con su foto liberada (COD-09): lo que debe frenar la aprobación es el cambio, no la falta de foto.
    await db.document.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, tripId: target.id, proofId: proof.id, filename: "foto.jpg",
        mimeType: "image/jpeg", sizeBytes: 1, bucket: "b", objectKey: `tenants/${tenant.slug}/trips/${target.reference}/evidence/foto.jpg`,
      },
    });
    let generated = false;
    hooks.duringPodUpload = async () => {
      generated = true;
      await db.proofOfDelivery.update({ where: { id: proof.id }, data: { receiverName: "Cambiado" } });
    };
    actAs(members.owner);
    const result = await approveProofAction(tenant.slug, idleActionResult, form({ tripId: target.id }));
    hooks.duringPodUpload = null;
    expect(generated).toBe(true);
    expect(result).toMatchObject({ status: "error" });
    expect((await db.proofOfDelivery.findUniqueOrThrow({ where: { id: proof.id } })).status).toBe("SUBMITTED");
  });
});

describe("el administrador asigna y revisa la entrega (AUTZ-07)", () => {
  it("asigna conductor y unidad a un viaje programado", async () => {
    const target = await trip("SCHEDULED");
    const equipment = await db.equipment.create({ data: { tenantId: tenant.id, code: "EP-E1", type: "Chasis" } });
    actAs(members.admin);
    const assigned = await assignTripAction(tenant.slug, idleActionResult, form({ tripId: target.id, vehicleId, driverId, equipmentId: equipment.id }));
    expect(assigned.status === "error" ? assigned.message : assigned.status).toBe("success");
    expect((await db.trip.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("ASSIGNED");
  });

  it("aprueba una entrega y rechaza otra", async () => {
    const approved = await trip("EVIDENCE_SUBMITTED", { driverId });
    const proof = await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: approved.id, receiverName: "Ana", signatureSvg: signature } });
    await db.document.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, tripId: approved.id, proofId: proof.id, filename: "foto.jpg",
        mimeType: "image/jpeg", sizeBytes: 1, bucket: "b", objectKey: `tenants/${tenant.slug}/trips/${approved.reference}/evidence/foto.jpg`,
      },
    });
    const rejected = await trip("EVIDENCE_SUBMITTED", { driverId });
    await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: rejected.id, receiverName: "Luis", signatureSvg: signature } });

    actAs(members.admin);
    expect(await approveProofAction(tenant.slug, idleActionResult, form({ tripId: approved.id }))).toMatchObject({ status: "success" });
    expect(await rejectProofAction(tenant.slug, idleActionResult, form({ tripId: rejected.id, reason: "Foto borrosa" }))).toMatchObject({ status: "success" });
    expect((await db.trip.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("EVIDENCE_APPROVED");
    expect((await db.trip.findUniqueOrThrow({ where: { id: rejected.id } })).status).toBe("EVIDENCE_PENDING");
  });
});
