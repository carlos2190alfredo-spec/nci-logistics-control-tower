import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { portalListFilters, type PortalScope } from "@/lib/server/portal-search";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/**
 * Búsqueda del portal del cliente (ADR-080) contra PostgreSQL real: aislamiento entre empresas y entre clientes de
 * una misma empresa, y sin abrir lo que el cliente no ve. Los tres clientes tienen datos con el mismo texto.
 */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
/** `own` y `neighbor` son de la empresa A; `foreign`, de la B. */
let own: PortalScope;
let neighbor: PortalScope;
let foreign: PortalScope;

async function seedCustomer(scope: PortalScope, serviceTypeId: string, mark: string) {
  const base = { tenantId: scope.tenantId, customerAccountId: scope.customerAccountId };
  const request = await db.serviceRequest.create({
    data: {
      ...base, serviceTypeId, reference: `ZZ-PS-${mark}-SR`, status: "REQUESTED", origin: "Puerto Compartido", destination: "Bodega",
      requestedDate: new Date("2026-12-01T12:00:00Z"), internalNotes: "interno-secreto",
      cargoDetails: { container: { number: `ZZCU${mark}0001`, bookingReference: `BK-${mark}-50%` } },
    },
  });
  const trip = await db.trip.create({
    data: {
      ...base, serviceTypeId, serviceRequestId: request.id, reference: `ZZ-PS-${mark}-TR`, status: "IN_TRANSIT",
      origin: "Puerto Compartido", destination: "Bodega", scheduledAt: new Date("2026-12-01T12:00:00Z"),
    },
  });
  await db.incident.createMany({
    data: [
      { ...base, tripId: trip.id, category: "Demora compartida", internalDescription: "interno-secreto", visibleToCustomer: true, customerMessage: "Aviso compartido" },
      { ...base, tripId: trip.id, category: "Interna compartida", internalDescription: "interno-secreto", visibleToCustomer: false, customerMessage: "Borrador compartido" },
    ],
  });
  await db.document.createMany({
    data: (["CUSTOMER_VISIBLE", "INTERNAL"] as const).map((visibility) => ({
      ...base, tripId: trip.id, filename: `compartido-${mark}-${visibility}.pdf`, mimeType: "application/pdf",
      bucket: "zz-ps", objectKey: `${scope.tenantId}/${mark}/${visibility}`, sizeBytes: 1, visibility,
    })),
  });
}

async function search(scope: PortalScope, query: string | null) {
  const filters = portalListFilters(scope, query);
  const [requests, trips, incidents, documents] = await Promise.all([
    db.serviceRequest.findMany({ where: filters.requests }),
    db.trip.findMany({ where: filters.trips }),
    db.incident.findMany({ where: filters.incidents }),
    db.document.findMany({ where: filters.documents }),
  ]);
  return {
    requests: requests.map((row) => row.reference),
    trips: trips.map((row) => row.reference),
    incidents: incidents.map((row) => row.category),
    documents: documents.map((row) => row.filename),
  };
}

const nothing = { requests: [], trips: [], incidents: [], documents: [] };
const everythingOfOwn = {
  requests: ["ZZ-PS-OWN-SR"],
  trips: ["ZZ-PS-OWN-TR"],
  incidents: ["Demora compartida"],
  documents: ["compartido-OWN-CUSTOMER_VISIBLE.pdf"],
};

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  const basicsA = await createBasics(db, a.id);
  const basicsB = await createBasics(db, b.id);
  const second = await db.customerAccount.create({ data: { tenantId: a.id, code: "CLI-2", name: "Cliente vecino" } });
  own = { tenantId: a.id, customerAccountId: basicsA.customerId };
  neighbor = { tenantId: a.id, customerAccountId: second.id };
  foreign = { tenantId: b.id, customerAccountId: basicsB.customerId };
  await seedCustomer(own, basicsA.serviceTypeId, "OWN");
  await seedCustomer(neighbor, basicsA.serviceTypeId, "NEI");
  await seedCustomer(foreign, basicsB.serviceTypeId, "FOR");
});

afterAll(async () => {
  await db.document.deleteMany({ where: { tenantId: { in: [a.id, b.id] } } });
  await db.incident.deleteMany({ where: { tenantId: { in: [a.id, b.id] } } });
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("búsqueda del portal (BD real)", () => {
  it("un texto que comparten los tres clientes solo devuelve lo propio y visible", async () => {
    await expect(search(own, "compartid")).resolves.toEqual(everythingOfOwn);
  });

  it("sin búsqueda, las listas siguen atadas a la empresa y al cliente", async () => {
    await expect(search(own, null)).resolves.toEqual(everythingOfOwn);
  });

  it("la referencia, el contenedor o el booking de otro cliente u otra empresa no dan nada", async () => {
    for (const query of ["ZZ-PS-NEI", "ZZ-PS-FOR", "ZZCUNEI", "BK-FOR"]) {
      await expect(search(own, query), query).resolves.toEqual(nothing);
    }
  });

  it("una cuenta de cliente de otra empresa no abre nada", async () => {
    await expect(search({ tenantId: a.id, customerAccountId: foreign.customerAccountId }, "compartid")).resolves.toEqual(nothing);
  });

  it("encuentra por referencia del viaje, también incidencias y documentos, sin distinguir mayúsculas", async () => {
    const found = await search(own, "zz-ps-own-tr");
    expect(found).toEqual({ ...everythingOfOwn, requests: [] });
  });

  it("encuentra la solicitud y el viaje por el contenedor o el booking que escribió el cliente", async () => {
    for (const query of ["zzcuown0001", "bk-own"]) {
      await expect(search(own, query), query).resolves.toEqual({ ...nothing, requests: ["ZZ-PS-OWN-SR"], trips: ["ZZ-PS-OWN-TR"] });
    }
  });

  it("el texto interno no sirve para encontrar nada", async () => {
    await expect(search(own, "interno-secreto")).resolves.toEqual(nothing);
    await expect(search(own, "Borrador compartido")).resolves.toEqual(nothing);
    await expect(search(own, "INTERNAL")).resolves.toEqual(nothing);
  });

  it("% y _ son texto literal, no comodines", async () => {
    await expect(search(own, "%%")).resolves.toEqual(nothing);
    await expect(search(own, "__")).resolves.toEqual(nothing);
    await expect(search(own, "OWN-50%")).resolves.toEqual({ ...nothing, requests: ["ZZ-PS-OWN-SR"], trips: ["ZZ-PS-OWN-TR"] });
  });

  it("un dato cruzado (incidencia propia sobre el viaje de otro cliente) no se encuentra por esa referencia", async () => {
    const theirs = await db.trip.findFirstOrThrow({ where: { tenantId: a.id, customerAccountId: neighbor.customerAccountId } });
    const crossed = await db.incident.create({
      data: { tenantId: a.id, customerAccountId: own.customerAccountId, tripId: theirs.id, category: "Cruzada", internalDescription: "x", visibleToCustomer: true },
    });
    await expect(search(own, "ZZ-PS-NEI")).resolves.toEqual(nothing);
    await db.incident.delete({ where: { id: crossed.id } });
  });
});
