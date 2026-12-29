import { describe, expect, it } from "vitest";
import { portalRequestValues } from "@/lib/domain/portal-request-values";

const base = {
  serviceTypeId: "s1",
  origin: "MIT",
  destination: "Balboa",
  requestedDate: new Date("2027-03-01T14:30:00Z"),
  priority: "NORMAL",
  customerNotes: null,
};

describe("portalRequestValues", () => {
  it("devuelve la hora de Panamá y los datos del contenedor como los pide el formulario", () => {
    const values = portalRequestValues({
      ...base,
      cargoDetails: { contact: { name: "Ana", phone: "6000" }, container: { number: "MSCU1", emptyReturnRequired: false, loadStatus: "EMPTY" } },
    });
    expect(values).toMatchObject({
      requestedDate: "2027-03-01T09:30",
      contactName: "Ana",
      containerNumber: "MSCU1",
      emptyReturnRequired: "NO",
      loadStatus: "EMPTY",
    });
  });

  it("tolera una solicitud sin contenedor ni contacto", () => {
    expect(portalRequestValues({ ...base, cargoDetails: null })).toMatchObject({ containerNumber: undefined, contactName: undefined });
  });
});
