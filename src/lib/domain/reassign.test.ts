import { describe, expect, it } from "vitest";
import { judgeLateUpload, LATE_UPLOAD_WINDOW_MS, removalOf, wasUploadedAfterChange, type AssignmentSpan } from "@/lib/domain/reassign";

const at = (iso: string) => new Date(iso);
const spans: AssignmentSpan[] = [
  { createdAt: at("2026-12-01T08:00:00Z"), driverUserId: "ana" },
  { createdAt: at("2026-12-01T09:00:00Z"), driverUserId: "ana" },
  { createdAt: at("2026-12-01T12:00:00Z"), driverUserId: "beto" },
];

describe("removalOf", () => {
  it("dice desde cuándo y hasta cuándo llevó el viaje quien ya no lo lleva", () => {
    expect(removalOf(spans, "ana")).toEqual({ assignedAt: at("2026-12-01T08:00:00Z"), removedAt: at("2026-12-01T12:00:00Z") });
  });
  it("no aplica a quien lo lleva ahora ni a quien nunca lo llevó", () => {
    expect(removalOf(spans, "beto")).toBeNull();
    expect(removalOf(spans, "carla")).toBeNull();
  });
  it("cuenta desde la última vez que lo perdió", () => {
    const back = [...spans, { createdAt: at("2026-12-01T13:00:00Z"), driverUserId: "ana" }, { createdAt: at("2026-12-01T15:00:00Z"), driverUserId: "beto" }];
    expect(removalOf(back, "ana")).toEqual({ assignedAt: at("2026-12-01T13:00:00Z"), removedAt: at("2026-12-01T15:00:00Z") });
  });
});

describe("wasUploadedAfterChange", () => {
  const upload = (uploadedById: string | null, iso: string) => ({ uploadedById, createdAt: at(iso) });
  it("marca solo lo que sube el conductor anterior después del cambio", () => {
    expect(wasUploadedAfterChange(spans, upload("ana", "2026-12-01T12:30:00Z"))).toBe(true);
    expect(wasUploadedAfterChange(spans, upload("ana", "2026-12-01T11:00:00Z"))).toBe(false);
    expect(wasUploadedAfterChange(spans, upload("beto", "2026-12-01T12:30:00Z"))).toBe(false);
    expect(wasUploadedAfterChange(spans, upload("oficina", "2026-12-01T12:30:00Z"))).toBe(false);
    expect(wasUploadedAfterChange(spans, upload(null, "2026-12-01T12:30:00Z"))).toBe(false);
  });
});

describe("judgeLateUpload", () => {
  const assignedAt = at("2026-12-01T08:00:00Z");
  const removedAt = at("2026-12-01T12:00:00Z");
  const receivedAt = at("2026-12-01T14:00:00Z");
  const judge = (captured: string, phoneNow = receivedAt.toISOString()) =>
    judgeLateUpload({ assignedAt, removedAt, capturedAtDevice: at(captured).getTime(), deviceNow: at(phoneNow).getTime(), receivedAt });

  it("acepta lo tomado antes del cambio y rechaza lo posterior", () => {
    expect(judge("2026-12-01T11:59:00Z")).toMatchObject({ ok: true });
    expect(judge("2026-12-01T12:00:00Z")).toEqual({ ok: false, reason: "after_change" });
    expect(judge("2026-12-01T13:00:00Z")).toEqual({ ok: false, reason: "after_change" });
  });
  it("corrige un reloj mal puesto, adelantado o atrasado", () => {
    // Teléfono un día adelantado: la foto de las 11:00 reales viene fechada mañana.
    expect(judge("2026-12-02T11:00:00Z", "2026-12-02T14:00:00Z")).toMatchObject({ ok: true, capturedAt: at("2026-12-01T11:00:00Z") });
    // Teléfono tres horas atrasado: una foto tomada DESPUÉS del cambio (13:00 reales) parece de las 10:00.
    expect(judge("2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z")).toEqual({ ok: false, reason: "after_change" });
  });
  it("sin las dos horas, o con una captura posterior al envío, no hay forma de comprobar", () => {
    expect(judgeLateUpload({ assignedAt, removedAt, capturedAtDevice: Number.NaN, deviceNow: Number.NaN, receivedAt })).toEqual({ ok: false, reason: "clock_missing" });
    expect(judge("2026-12-01T15:00:00Z")).toEqual({ ok: false, reason: "clock_missing" });
  });
  it("no acepta nada de antes de tener el viaje ni pasado el plazo", () => {
    expect(judge("2026-11-30T11:00:00Z")).toEqual({ ok: false, reason: "before_assignment" });
    const late = new Date(removedAt.getTime() + LATE_UPLOAD_WINDOW_MS + 1000);
    expect(judgeLateUpload({ assignedAt, removedAt, capturedAtDevice: at("2026-12-01T11:00:00Z").getTime(), deviceNow: late.getTime(), receivedAt: late })).toEqual({ ok: false, reason: "window" });
  });
});
