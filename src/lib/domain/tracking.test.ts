import { describe, expect, it } from "vitest";
import {
  isTrackingMilestone,
  normalizeRecipientEmail,
  publicTimeline,
  TRACKING_MILESTONES,
  TRACKING_TOKEN_PATTERN,
  TRACKING_TTL_DAYS,
  trackingExpiry,
  trackingLinkState,
} from "@/lib/domain/tracking";

const NOW = new Date("2026-12-04T12:00:00Z");

describe("seguimiento para el cliente final (ADR-043)", () => {
  it("un enlace vigente está ACTIVE; vencido o revocado deja de servir", () => {
    expect(trackingLinkState({ expiresAt: new Date("2026-12-05T00:00:00Z"), revokedAt: null }, NOW)).toBe("ACTIVE");
    expect(trackingLinkState({ expiresAt: new Date("2026-12-04T12:00:00Z"), revokedAt: null }, NOW)).toBe("EXPIRED");
    expect(trackingLinkState({ expiresAt: new Date("2026-12-05T00:00:00Z"), revokedAt: NOW }, NOW)).toBe("REVOKED");
  });

  it("revocado manda sobre vencido", () => {
    expect(trackingLinkState({ expiresAt: new Date("2026-01-01T00:00:00Z"), revokedAt: NOW }, NOW)).toBe("REVOKED");
  });

  it("la vigencia es de 30 días desde la creación", () => {
    expect(trackingExpiry(NOW).getTime() - NOW.getTime()).toBe(TRACKING_TTL_DAYS * 24 * 3600 * 1000);
    expect(TRACKING_TTL_DAYS).toBe(30);
  });

  it("solo confirmado, en ruta y entregado disparan correo", () => {
    expect(Object.keys(TRACKING_MILESTONES).sort()).toEqual(["DELIVERED", "DRIVER_CONFIRMED", "IN_TRANSIT"]);
    expect(isTrackingMilestone("IN_TRANSIT")).toBe(true);
    expect(isTrackingMilestone("ARRIVED_AT_ORIGIN")).toBe(false);
    expect(isTrackingMilestone("DELIVERY_FAILED")).toBe(false);
    expect(isTrackingMilestone("CANCELLED")).toBe(false);
  });

  it("acepta un correo normal y lo normaliza", () => {
    expect(normalizeRecipientEmail("  Cliente@Empresa.COM ")).toBe("cliente@empresa.com");
  });

  it.each([
    "",
    "no-es-correo",
    "a@b",
    "uno@x.com,dos@y.com",
    "uno@x.com;dos@y.com",
    "uno@x.com dos@y.com",
    "<script>@x.com",
    'a"b@x.com',
    "a@x.com\r\nBcc: otro@y.com",
    `${"a".repeat(250)}@x.com`,
  ])("rechaza %j como destinatario", (value) => {
    expect(normalizeRecipientEmail(value)).toBeNull();
  });

  it("valida la forma del token antes de consultar la base", () => {
    expect(TRACKING_TOKEN_PATTERN.test("A".repeat(43))).toBe(true);
    expect(TRACKING_TOKEN_PATTERN.test("corto")).toBe(false);
    expect(TRACKING_TOKEN_PATTERN.test("../../etc/passwd" + "a".repeat(20))).toBe(false);
    expect(TRACKING_TOKEN_PATTERN.test("a".repeat(101))).toBe(false);
  });

  it("una reprogramación (sin cambio de estado) no aparece como hito nuevo en el enlace público", () => {
    const timeline = publicTimeline(
      [
        { fromStatus: "CONFIRMED", toStatus: "ASSIGNED", createdAt: new Date("2026-12-04T08:00:00Z"), visibleToCustomer: true },
        { fromStatus: "ASSIGNED", toStatus: "ASSIGNED", createdAt: new Date("2026-12-05T08:00:00Z"), visibleToCustomer: true },
      ],
      (status) => status,
    );
    expect(timeline).toEqual([{ label: "ASSIGNED", at: new Date("2026-12-04T08:00:00Z") }]);
  });

  it("la línea de tiempo pública solo incluye lo visible, con estado y hora, ordenada del más reciente al más antiguo", () => {
    const timeline = publicTimeline(
      [
        { toStatus: "IN_TRANSIT", createdAt: new Date("2026-12-04T10:00:00Z"), visibleToCustomer: true },
        { toStatus: "ASSIGNED", createdAt: new Date("2026-12-04T08:00:00Z"), visibleToCustomer: false },
        { toStatus: "DRIVER_CONFIRMED", createdAt: new Date("2026-12-04T09:00:00Z"), visibleToCustomer: true },
      ],
      (status) => `estado:${status}`,
    );
    expect(timeline.map((entry) => entry.label)).toEqual(["estado:IN_TRANSIT", "estado:DRIVER_CONFIRMED"]);
    expect(Object.keys(timeline[0]).sort()).toEqual(["at", "label"]);
  });
});
