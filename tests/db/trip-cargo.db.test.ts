import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";
import { DriverCargoInfo } from "@/components/trips/driver-cargo-info";
import { driverContainers } from "@/lib/domain/driver-cargo";
import { getTripCargo } from "@/lib/server/trip-cargo";

/** Contenedor y carga peligrosa de un viaje: solo lo de la empresa y lo que sigue vivo. */
const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let tripId: string;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  const basics = await createBasics(db, tenant.id);
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: "V-CARGA",
      origin: "MIT",
      destination: "Balboa",
      scheduledAt: new Date("2027-03-01T12:00:00Z"),
    },
  });
  tripId = trip.id;
  await db.container.createMany({
    data: [
      { tenantId: tenant.id, tripId, reference: "C-1", operationType: "IMPORTACION", containerNumber: "MSCU1", sealNumber: "S-9", booking: "BK-9" },
      { tenantId: tenant.id, tripId, reference: "C-2", operationType: "IMPORTACION", status: "CANCELADO" },
    ],
  });
  await db.hazmatShipment.createMany({
    data: [
      {
        tenantId: tenant.id, tripId, reference: "HZ-1", productName: "Diésel", unNumber: "UN1202", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
        emergencyContacts: "Cisproquim 800-0000", authorizedRoute: "Corredor Sur", authorizedSchedule: "06:00 a 18:00",
      },
      { tenantId: tenant.id, tripId, reference: "HZ-2", productName: "Anulada", status: "CANCELADA" },
    ],
  });
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await db.$disconnect();
});

describe("getTripCargo", () => {
  it("otra empresa no ve nada de este viaje", async () => {
    expect((await getTripCargo(other.id, [tripId], { containers: true })).get(tripId)).toEqual({ containers: [], hazmat: [] });
  });

  it("trae solo lo vivo y lo propio, y el conductor lo ve entero", async () => {
    const cargo = (await getTripCargo(tenant.id, [tripId], { containers: true })).get(tripId)!;
    expect(cargo.containers.map((row) => row.reference)).toEqual(["C-1"]);
    expect(cargo.hazmat.map((row) => row.reference)).toEqual(["HZ-1"]);
    const html = renderToStaticMarkup(
      createElement(DriverCargoInfo, {
        containers: driverContainers(cargo.containers, null),
        hazmat: cargo.hazmat,
        departureBlocked: true,
        testId: "carga",
      }),
    );
    for (const text of ["MSCU1", "S-9", "BK-9", "UN1202", "Clase 3", "Cisproquim 800-0000", "Corredor Sur", "06:00 a 18:00", "no está aprobada"]) {
      expect(html).toContain(text);
    }
  });

  it("sin el módulo de contenedores no los consulta; la carga peligrosa se sigue viendo", async () => {
    const cargo = (await getTripCargo(tenant.id, [tripId], { containers: false })).get(tripId)!;
    expect(cargo.containers).toEqual([]);
    expect(cargo.hazmat).toHaveLength(1);
  });
});
