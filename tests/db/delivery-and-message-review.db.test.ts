import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * ADR-077: (1) una entrega no se aprueba sin al menos una foto que operaciones pueda abrir (COD-09) y (2) el mensaje
 * del conductor para el cliente espera la revisión de operaciones. Guardas de sesión reales.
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
vi.mock("@/lib/server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/storage")>()),
  uploadBuffer: vi.fn(),
}));

import { sendLocalNotification } from "@/lib/providers/notifications";
import { approveProofAction, reportIncidentAction } from "@/lib/server/actions";
import { idleActionResult } from "@/lib/server/action-result";
import * as incidentActions from "@/lib/server/incident-actions";
import { processOfflineBatch } from "@/lib/server/offline-sync";
import { processSyncActionBatch } from "@/lib/server/sync-actions/processor";

const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const members = {} as Record<"owner" | "dispatcher" | "safety" | "driver", Member>;
let driverId = "";
let seq = 0;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const redirected = (promise: Promise<unknown>) => promise.then(() => "sin redirección", (error: Error) => error.message);

function trip(status: string, tenantId = tenant.id, scope: TenantBasics = basics, driver: string | null = driverId) {
  const n = ++seq;
  return db.trip.create({
    data: {
      tenantId, customerAccountId: scope.customerId, serviceTypeId: scope.serviceTypeId, reference: `DMR-${n}`, driverId: driver,
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(Date.now() + n * 86_400_000), status: status as never,
    },
  });
}

async function submittedDelivery() {
  const target = await trip("EVIDENCE_SUBMITTED");
  const proof = await db.proofOfDelivery.create({
    data: { tenantId: tenant.id, tripId: target.id, receiverName: "Recibe", signatureSvg: "data:," },
  });
  return { trip: target, proofId: proof.id };
}

/** Un archivo de la evidencia como lo deja la canalización: adjunto y, solo si ya se liberó, su documento. */
async function evidenceFile(
  delivery: { trip: { id: string }; proofId: string },
  options: { mimeType?: string; status?: string; linked?: boolean; document?: boolean } = {},
) {
  const { mimeType = "image/jpeg", status = "AVAILABLE", linked = true } = options;
  const released = options.document ?? status === "AVAILABLE";
  const name = `${randomUUID()}.${mimeType === "application/pdf" ? "pdf" : "jpg"}`;
  const objectKey = `tenants/${tenant.slug}/trips/x/evidence/${name}`;
  await db.fileAttachment.create({
    data: {
      tenantId: tenant.id, tripId: delivery.trip.id, proofId: linked ? delivery.proofId : null, uploadedById: members.driver.userId,
      filename: name, mimeType, sizeBytes: 10, bucket: "b", quarantineKey: `quarantine/${objectKey}`,
      objectKey: released ? objectKey : null, status: status as never,
    },
  });
  if (!released) return;
  await db.document.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, tripId: delivery.trip.id, proofId: linked ? delivery.proofId : null,
      filename: name, mimeType, sizeBytes: 10, bucket: "b", objectKey, visibility: "INTERNAL", uploadedById: members.driver.userId,
    },
  });
}

const approve = (tripId: string) => approveProofAction(tenant.slug, idleActionResult, form({ tripId }));

async function expectNotApproved(tripId: string) {
  expect((await db.trip.findUniqueOrThrow({ where: { id: tripId } })).status).toBe("EVIDENCE_SUBMITTED");
  expect((await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId } })).status).toBe("SUBMITTED");
  expect(await db.document.count({ where: { tripId, objectKey: { contains: "/pod/" } } })).toBe(0);
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  members.owner = await createMember(db, tenant.id, "TENANT_OWNER");
  members.dispatcher = await createMember(db, tenant.id, "DISPATCHER");
  members.safety = await createMember(db, tenant.id, "SAFETY_MANAGER");
  members.driver = await createMember(db, tenant.id, "DRIVER");
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: members.driver.userId, code: "DMR-C1", name: "Conductor", license: "L1" } })).id;
});

beforeEach(() => vi.mocked(sendLocalNotification).mockClear());

afterAll(async () => {
  currentSession.token = "";
  await db.document.deleteMany({ where: { tenantId: tenant.id } });
  await db.fileAttachment.deleteMany({ where: { tenantId: tenant.id } });
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, Object.values(members).map((member) => member.userId));
  await db.$disconnect();
});

describe("aprobar exige una foto liberada (COD-09)", () => {
  beforeEach(() => actAs(members.owner));

  it("no aprueba sin ningún archivo ni con solo un PDF, y dice qué hacer", async () => {
    const empty = await submittedDelivery();
    const onlyPdf = await submittedDelivery();
    await evidenceFile(onlyPdf, { mimeType: "application/pdf" });
    for (const delivery of [empty, onlyPdf]) {
      const result = await approve(delivery.trip.id);
      expect(result).toMatchObject({ status: "error" });
      expect(result.status === "error" && result.message).toMatch(/foto[\s\S]*Rechace la evidencia/);
      await expectNotApproved(delivery.trip.id);
    }
  });

  it("no aprueba con la foto todavía en revisión ni con una foto que no quedó ligada a la entrega", async () => {
    const pending = await submittedDelivery();
    await evidenceFile(pending, { status: "PENDING_SCAN" });
    const waiting = await approve(pending.trip.id);
    expect(waiting.status === "error" && waiting.message).toMatch(/revisión de seguridad/);
    await expectNotApproved(pending.trip.id);

    const unlinked = await submittedDelivery();
    await evidenceFile(unlinked, { linked: false });
    expect(await approve(unlinked.trip.id)).toMatchObject({ status: "error" });
    await expectNotApproved(unlinked.trip.id);
  });

  it("no cuenta un documento cuyo archivo dejó de estar disponible", async () => {
    const delivery = await submittedDelivery();
    await evidenceFile(delivery, { status: "REJECTED", document: true });
    expect(await approve(delivery.trip.id)).toMatchObject({ status: "error" });
    await expectNotApproved(delivery.trip.id);
  });

  it("aprueba con una foto liberada, aunque además haya un PDF en cuarentena", async () => {
    const delivery = await submittedDelivery();
    await evidenceFile(delivery);
    await evidenceFile(delivery, { mimeType: "application/pdf", status: "QUARANTINE" });
    expect(await approve(delivery.trip.id)).toMatchObject({ status: "success" });
    expect((await db.trip.findUniqueOrThrow({ where: { id: delivery.trip.id } })).status).toBe("EVIDENCE_APPROVED");
  });
});

type Via = "en línea" | "cola del conductor" | "sync-actions";
const VIAS: Via[] = ["en línea", "cola del conductor", "sync-actions"];

/** El mismo incidente con mensaje para el cliente, por cada una de las tres vías. */
async function report(via: Via, author: "driver" | "dispatcher", tripId: string, message = "Vamos con retraso") {
  const role = author === "driver" ? ("DRIVER" as const) : ("DISPATCHER" as const);
  const member = members[author];
  actAs(member);
  if (via === "en línea") {
    await redirected(reportIncidentAction(tenant.slug, idleActionResult, form({ tripId, internalDescription: "Llanta", customerMessage: message })));
    return;
  }
  if (via === "sync-actions") {
    const [result] = await processSyncActionBatch(
      { userId: member.userId, userName: "x", tenantId: tenant.id, tenantSlug: tenant.slug, role },
      [{ schemaVersion: 1, idempotencyKey: randomUUID(), clientQueuedAt: new Date().toISOString(), localSequence: 0, tenantSlug: tenant.slug, actionId: "incident.report", formData: { tripId, category: "Retraso", internalDescription: "Llanta", ...(message ? { customerMessage: message } : {}) } }],
    );
    expect(result).toMatchObject({ status: "ACCEPTED" });
    return;
  }
  const [result] = await processOfflineBatch(
    { userId: member.userId, userName: "x", tenantId: tenant.id, tenantSlug: tenant.slug, driverId, role },
    [{ schemaVersion: 1, idempotencyKey: randomUUID(), clientQueuedAt: new Date().toISOString(), localSequence: 1, payload: { actionType: "trip.incident", tripId, category: "Retraso", internalDescription: "Llanta", ...(message ? { customerMessage: message } : {}) } }],
  );
  expect(result).toMatchObject({ status: "ACCEPTED" });
}

const reviewNotices = () =>
  vi.mocked(sendLocalNotification).mock.calls.map(([input]) => input).filter((input) => input.subject.startsWith("Mensaje para el cliente por revisar"));

const incidentOf = (tripId: string) => db.incident.findFirstOrThrow({ where: { tripId } });

describe("el mensaje del conductor espera revisión", () => {
  it.each(VIAS)("%s: queda pendiente, avisa a operaciones y no se publica", async (via) => {
    const target = await trip("IN_TRANSIT");
    await report(via, "driver", target.id);
    const incident = await incidentOf(target.id);
    expect(incident).toMatchObject({ tenantId: tenant.id, customerMessage: "Vamos con retraso", visibleToCustomer: false });
    expect(reviewNotices()).toEqual([expect.objectContaining({ tenantId: tenant.id, channel: "PORTAL", recipient: "operations", subject: `Mensaje para el cliente por revisar ${target.reference}` })]);
    // El aviso no lleva el texto sin revisar.
    expect(reviewNotices()[0]!.body).not.toContain("Vamos con retraso");
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, entityId: incident.id } })).toBe(1);
  });

  it.each(VIAS)("%s: lo que escribe operaciones se publica como hoy, sin aviso de revisión", async (via) => {
    // La cola del conductor la usa quien tiene ficha de conductor; el despachador no la tiene en este viaje.
    const target = await trip("IN_TRANSIT", tenant.id, basics, via === "cola del conductor" ? driverId : null);
    if (via === "cola del conductor") return;
    await report(via, "dispatcher", target.id);
    expect(await incidentOf(target.id)).toMatchObject({ customerMessage: "Vamos con retraso", visibleToCustomer: true });
    expect(reviewNotices()).toEqual([]);
  });

  it.each(VIAS)("%s: sin mensaje para el cliente no hay nada que revisar", async (via) => {
    const target = await trip("IN_TRANSIT");
    await report(via, "driver", target.id, "");
    expect(await incidentOf(target.id)).toMatchObject({ customerMessage: null, visibleToCustomer: false });
    expect(reviewNotices()).toEqual([]);
  });
});

async function pendingIncident() {
  const target = await trip("IN_TRANSIT");
  await report("sync-actions", "driver", target.id, "vamos tarde x culpa del puerto");
  return incidentOf(target.id);
}

const approveMessage = (incidentId: string, message: string) =>
  incidentActions.approveCustomerMessageAction(tenant.slug, idleActionResult, form({ incidentId, message }));
const discardMessage = (incidentId: string) => incidentActions.discardCustomerMessageAction(tenant.slug, idleActionResult, form({ incidentId }));
const current = (id: string) => db.incident.findUniqueOrThrow({ where: { id } });

describe("revisión del mensaje", () => {
  it("se publica corregido y queda auditado con el antes y el después; no se revisa dos veces", async () => {
    const incident = await pendingIncident();
    actAs(members.dispatcher);
    expect(await approveMessage(incident.id, "  Hay una demora en el puerto.  ")).toMatchObject({ status: "success" });
    expect(await current(incident.id)).toMatchObject({ customerMessage: "Hay una demora en el puerto.", visibleToCustomer: true });
    const log = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, entityId: incident.id, action: "incident.message.approve" } });
    expect(log).toMatchObject({ actorId: members.dispatcher.userId, before: { customerMessage: "vamos tarde x culpa del puerto" }, after: { customerMessage: "Hay una demora en el puerto." } });

    for (const result of [await approveMessage(incident.id, "Otra cosa"), await discardMessage(incident.id)]) {
      expect(result).toMatchObject({ status: "error" });
    }
    expect(await current(incident.id)).toMatchObject({ customerMessage: "Hay una demora en el puerto.", visibleToCustomer: true });
  });

  it("se descarta: el cliente no lo ve y el texto original queda en la auditoría", async () => {
    const incident = await pendingIncident();
    actAs(members.owner);
    expect(await discardMessage(incident.id)).toMatchObject({ status: "success" });
    expect(await current(incident.id)).toMatchObject({ customerMessage: null, visibleToCustomer: false, internalDescription: "Llanta", status: "OPEN" });
    const log = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, entityId: incident.id, action: "incident.message.discard" } });
    expect(log).toMatchObject({ actorId: members.owner.userId, before: { customerMessage: "vamos tarde x culpa del puerto" } });
    expect(await approveMessage(incident.id, "tarde")).toMatchObject({ status: "error" });
    expect(await current(incident.id)).toMatchObject({ visibleToCustomer: false });
  });

  it("no publica un mensaje vacío", async () => {
    const incident = await pendingIncident();
    actAs(members.dispatcher);
    expect(await approveMessage(incident.id, "   ")).toMatchObject({ status: "error" });
    expect(await current(incident.id)).toMatchObject({ visibleToCustomer: false, customerMessage: "vamos tarde x culpa del puerto" });
  });

  it("solo operaciones: ni seguridad ni el conductor publican o descartan", async () => {
    const incident = await pendingIncident();
    for (const member of [members.safety, members.driver]) {
      actAs(member);
      await redirected(approveMessage(incident.id, "publicado sin permiso"));
      await redirected(discardMessage(incident.id));
      expect(await current(incident.id)).toMatchObject({ visibleToCustomer: false, customerMessage: "vamos tarde x culpa del puerto" });
    }
  });

  it("no toca la incidencia de otra empresa", async () => {
    const other = await createTestTenant(db);
    try {
      const otherBasics = await createBasics(db, other.id);
      const foreignTrip = await trip("IN_TRANSIT", other.id, otherBasics, null);
      const foreign = await db.incident.create({
        data: { tenantId: other.id, tripId: foreignTrip.id, category: "Retraso", internalDescription: "x", customerMessage: "ajeno" },
      });
      actAs(members.owner);
      expect(await approveMessage(foreign.id, "intruso")).toMatchObject({ status: "error" });
      expect(await discardMessage(foreign.id)).toMatchObject({ status: "error" });
      expect(await current(foreign.id)).toMatchObject({ customerMessage: "ajeno", visibleToCustomer: false });
    } finally {
      await destroyTestTenant(db, other.id);
    }
  });
});
