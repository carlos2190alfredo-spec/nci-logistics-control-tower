import { describe, expect, it } from "vitest";
import { assignmentMails, readEmailPrefs, type AssignmentBefore } from "@/lib/domain/party-mail";

describe("readEmailPrefs", () => {
  it.each([undefined, null, {}, "true", [], { emailCustomers: "true", emailDrivers: 1 }])("%j: todo apagado", (value) => {
    expect(readEmailPrefs(value)).toEqual({ emailCustomers: false, emailDrivers: false });
  });

  it("solo un true literal enciende cada interruptor", () => {
    expect(readEmailPrefs({ emailCustomers: true })).toEqual({ emailCustomers: true, emailDrivers: false });
    expect(readEmailPrefs({ emailDrivers: true, otra: 1 })).toEqual({ emailCustomers: false, emailDrivers: true });
  });
});

describe("assignmentMails", () => {
  const at = new Date("2099-03-01T13:00:00Z");
  const before: AssignmentBefore = { status: "ASSIGNED", driver_id: "d-1", vehicle_id: "v-1", equipment_id: null, scheduled_at: at };
  const same = { driverId: "d-1", vehicleId: "v-1", equipmentId: null, scheduledAt: at };

  it("repetir la misma asignación no avisa a nadie", () => {
    expect(assignmentMails(before, same)).toEqual({ drivers: [], customerRescheduled: false });
  });

  it("primer conductor: asignado", () => {
    expect(assignmentMails({ ...before, status: "CONFIRMED", driver_id: null, vehicle_id: null }, same).drivers).toEqual([
      { driverId: "d-1", event: "assigned" },
    ]);
  });

  it("cambio de conductor: retirado al anterior y asignado al nuevo", () => {
    expect(assignmentMails(before, { ...same, driverId: "d-2" }).drivers).toEqual([
      { driverId: "d-1", event: "removed" },
      { driverId: "d-2", event: "assigned" },
    ]);
  });

  it("otra fecha con el mismo conductor: reprogramado, y el cliente también", () => {
    expect(assignmentMails(before, { ...same, scheduledAt: new Date("2099-03-02T13:00:00Z") })).toEqual({
      drivers: [{ driverId: "d-1", event: "rescheduled" }],
      customerRescheduled: true,
    });
  });

  it.each([
    ["otra unidad", before, { ...same, vehicleId: "v-2" }],
    ["otro equipo", before, { ...same, equipmentId: "e-1" }],
    ["ya había confirmado: tiene que confirmar otra vez", { ...before, status: "DRIVER_CONFIRMED" }, same],
  ])("%s: asignado de nuevo al mismo conductor", (_case, previous, after) => {
    expect(assignmentMails(previous, after).drivers).toEqual([{ driverId: "d-1", event: "assigned" }]);
  });
});
