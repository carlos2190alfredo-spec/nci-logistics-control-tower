import { describe, expect, it } from "vitest";
import {
  containerReminder,
  documentReminder,
  readExpiryReminderPref,
  REMINDER_MAX_LINES,
  reminderParagraphs,
  serviceReminder,
} from "@/lib/domain/expiry-reminders";
import type { ServiceDue } from "@/lib/fleet/service-due";

const now = new Date("2026-12-29T15:00:00Z");
const day = (value: string) => new Date(`${value}T00:00:00Z`);

describe("apagado por defecto", () => {
  it.each([undefined, null, {}, [], "true", { emailExpiryReminders: "true" }, { emailCustomers: true }])("%j no lo enciende", (value) => {
    expect(readExpiryReminderPref(value)).toBe(false);
  });

  it("solo un true literal lo enciende", () => {
    expect(readExpiryReminderPref({ emailExpiryReminders: true })).toBe(true);
  });
});

describe("documentos", () => {
  const document = { id: "doc-1", name: "Póliza", entityType: "VEHICULO" as const, alertDaysBefore: [30, 7] };

  it("fuera de sus plazos no avisa", () => {
    expect(documentReminder({ ...document, expiresAt: day("2027-03-01") }, now)).toBeNull();
    expect(documentReminder({ ...document, expiresAt: null }, now)).toBeNull();
  });

  it("cada plazo es una etapa distinta y vencer es otra", () => {
    expect(documentReminder({ ...document, expiresAt: day("2027-01-20") }, now)).toMatchObject({ stage: "d30", dueOn: "2027-01-20" });
    expect(documentReminder({ ...document, expiresAt: day("2027-01-03") }, now)).toMatchObject({ stage: "d7" });
    const expired = documentReminder({ ...document, expiresAt: day("2026-12-20") }, now);
    expect(expired).toMatchObject({ stage: "overdue" });
    expect(expired?.line).toContain("venció");
  });
});

describe("contenedores", () => {
  const container = {
    id: "c-1", reference: "REF-1", containerNumber: null, status: "LIBERADO" as const,
    pickupDeadline: day("2027-01-01"), returnDeadline: day("2027-01-20"), gateOutAt: null, emptyReturnedAt: null,
  };

  it("avisa del límite pendiente más cercano, pocos días antes", () => {
    expect(containerReminder(container, now)).toMatchObject({ subjectType: "container_pickup", stage: "soon", dueOn: "2027-01-01" });
    expect(containerReminder({ ...container, pickupDeadline: day("2027-01-15") }, now)).toBeNull();
  });

  it("un retiro pasado queda vencido y un contenedor cerrado no avisa", () => {
    expect(containerReminder({ ...container, pickupDeadline: day("2026-12-20") }, now)).toMatchObject({ stage: "overdue" });
    expect(containerReminder({ ...container, status: "CANCELADO" }, now)).toBeNull();
  });
});

describe("servicios y texto del correo", () => {
  const due: ServiceDue = {
    assetType: "VEHICULO", assetCode: "VH-1", state: "due_soon", reason: "km", dueAt: null, daysLeft: null,
    dueKm: 50000, kmLeft: 200, currentKm: 49800, odometerAt: null, lastKm: null,
  };

  it("sin fecha, la etapa lleva el kilometraje", () => {
    expect(serviceReminder(due, "id-1")).toMatchObject({ dueOn: "1970-01-01", stage: "due_soon:50000km" });
    expect(serviceReminder({ ...due, dueKm: null, dueAt: day("2027-01-05"), daysLeft: 7 }, "id-1")).toMatchObject({
      dueOn: "2027-01-05",
      stage: "due_soon",
    });
  });

  it("un correo largo se corta y dice cuántos faltan", () => {
    const paragraphs = reminderParagraphs(Array.from({ length: REMINDER_MAX_LINES + 3 }, (_, i) => ({ line: `L${i}` })));
    expect(paragraphs).toHaveLength(REMINDER_MAX_LINES + 2);
    expect(paragraphs).toContain("Y 3 más.");
  });
});
