import { describe, expect, it } from "vitest";
import {
  formatPositionAge,
  hasActiveLiveConsent,
  isLiveLocationLegallyApproved,
  LIVE_LOCATION_ACTIVE_STATUSES,
  LIVE_LOCATION_CONSENT_PARAGRAPHS,
  LIVE_LOCATION_CONSENT_VERSION,
  LIVE_LOCATION_RETENTION_DAYS,
  liveLocationPurgeCutoff,
  liveLocationRetentionCutoff,
  normalizeLivePoint,
  parseDeviceReport,
  shouldSendPoint,
} from "@/lib/domain/live-location";

const NOW = new Date("2026-12-22T15:00:00Z");

describe("ubicación en vivo: reglas puras (ADR-069)", () => {
  it("solo hay envío con un viaje en curso: de «en camino» a «entregando»; una entrega fallida lo detiene", () => {
    expect([...LIVE_LOCATION_ACTIVE_STATUSES].sort()).toEqual(
      [
        "ARRIVED_AT_DESTINATION",
        "ARRIVED_AT_ORIGIN",
          "DELIVERY_IN_PROGRESS",
        "EN_ROUTE_TO_ORIGIN",
        "IN_TRANSIT",
        "LOADING_OR_PICKUP",
        "WAITING_AT_ORIGIN",
      ].sort(),
    );
    for (const status of ["ASSIGNED", "DRIVER_CONFIRMED", "DELIVERY_FAILED", "DELIVERED", "CLOSED", "CANCELLED"]) {
      expect(LIVE_LOCATION_ACTIVE_STATUSES).not.toContain(status);
    }
  });

  it("no se puede encender sin la revisión legal de ESTA versión del texto", () => {
    expect(isLiveLocationLegallyApproved(undefined)).toBe(false);
    expect(isLiveLocationLegallyApproved("")).toBe(false);
    expect(isLiveLocationLegallyApproved("approved")).toBe(false);
    expect(isLiveLocationLegallyApproved("2026-01-v0")).toBe(false);
    expect(isLiveLocationLegallyApproved(LIVE_LOCATION_CONSENT_VERSION)).toBe(true);
  });

  it("el texto de consentimiento dice que es voluntario, cuánto se guarda y que el cliente no la ve", () => {
    const text = LIVE_LOCATION_CONSENT_PARAGRAPHS.join(" ");
    expect(text).toContain("voluntario");
    expect(text).toContain(`${LIVE_LOCATION_RETENTION_DAYS} días`);
    expect(text).toContain("Nunca se muestra a los clientes");
  });

  it("el consentimiento vale solo si está vigente y es de la versión actual", () => {
    expect(hasActiveLiveConsent(null)).toBe(false);
    expect(hasActiveLiveConsent({ textVersion: LIVE_LOCATION_CONSENT_VERSION, revokedAt: null })).toBe(true);
    expect(hasActiveLiveConsent({ textVersion: LIVE_LOCATION_CONSENT_VERSION, revokedAt: NOW })).toBe(false);
    expect(hasActiveLiveConsent({ textVersion: "vieja", revokedAt: null })).toBe(false);
  });

  it("normaliza a 5 decimales y descarta lo imposible, futuro o demasiado viejo", () => {
    const base = { latitude: 8.9800012, longitude: -79.5200049, accuracyM: 12.6, capturedAt: new Date(NOW.getTime() - 1000) };
    expect(normalizeLivePoint(base, NOW)).toEqual({ latitude: 8.98, longitude: -79.52, accuracyM: 13, capturedAt: base.capturedAt });
    expect(normalizeLivePoint({ ...base, accuracyM: null }, NOW)?.accuracyM).toBeNull();
    expect(normalizeLivePoint({ ...base, latitude: 91 }, NOW)).toBeNull();
    expect(normalizeLivePoint({ ...base, longitude: Number.NaN }, NOW)).toBeNull();
    expect(normalizeLivePoint({ ...base, accuracyM: -1 }, NOW)).toBeNull();
    expect(normalizeLivePoint({ ...base, capturedAt: new Date(NOW.getTime() + 5 * 60_000) }, NOW)).toBeNull();
    expect(normalizeLivePoint({ ...base, capturedAt: new Date(NOW.getTime() - 25 * 3_600_000) }, NOW)).toBeNull();
    expect(normalizeLivePoint({ ...base, capturedAt: new Date("no") }, NOW)).toBeNull();
  });

  it("lee el formulario de Traccar Client (id, lat, lon, timestamp en segundos, accuracy)", () => {
    const body = new URLSearchParams("id=CODIGO&lat=8.98&lon=-79.52&timestamp=1766415600&accuracy=15&speed=3&batt=80");
    expect(parseDeviceReport(body)).toEqual({
      code: "CODIGO",
      point: { latitude: 8.98, longitude: -79.52, accuracyM: 15, capturedAt: new Date(1766415600 * 1000) },
    });
  });

  it("un envío sin código no es un envío; con código y sin coordenadas no trae punto", () => {
    expect(parseDeviceReport(new URLSearchParams("lat=1&lon=1"))).toBeNull();
    expect(parseDeviceReport(new URLSearchParams("id=%20%20"))).toBeNull();
    expect(parseDeviceReport(new URLSearchParams("id=C&lat=8"))).toEqual({ code: "C", point: null });
    expect(parseDeviceReport(new URLSearchParams("id=C&lat=&lon=&timestamp=1766415600"))).toEqual({ code: "C", point: null });
    expect(parseDeviceReport(new URLSearchParams("id=C&lat=8&lon=1&timestamp=ayer"))).toEqual({ code: "C", point: null });
  });

  it("la app abierta envía como mucho un punto por minuto, o antes si avanzó 200 m", () => {
    const last = { latitude: 8.98, longitude: -79.52, atMs: 0 };
    expect(shouldSendPoint(null, last)).toBe(true);
    expect(shouldSendPoint(last, { ...last, atMs: 30_000 })).toBe(false);
    expect(shouldSendPoint(last, { ...last, atMs: 60_000 })).toBe(true);
    // ~330 m al norte en 30 s.
    expect(shouldSendPoint(last, { latitude: 8.983, longitude: -79.52, atMs: 30_000 })).toBe(true);
  });

  it("dice hace cuánto fue la última posición, sin inventar una actual", () => {
    expect(formatPositionAge(new Date(NOW.getTime() - 20_000), NOW)).toBe("hace menos de 1 min");
    expect(formatPositionAge(new Date(NOW.getTime() - 7 * 60_000), NOW)).toBe("hace 7 min");
    expect(formatPositionAge(new Date(NOW.getTime() - 3 * 3_600_000), NOW)).toBe("hace 3 h");
    expect(formatPositionAge(new Date(NOW.getTime() - 49 * 3_600_000), NOW)).toBe("hace 2 días");
  });

  it("la caducidad corta a los 7 días", () => {
    expect(liveLocationRetentionCutoff(NOW).toISOString()).toBe("2026-12-15T15:00:00.000Z");
    // La purga es diaria: borra un día antes para que ningún punto llegue a pasar del plazo.
    expect(liveLocationPurgeCutoff(NOW).toISOString()).toBe("2026-12-16T15:00:00.000Z");
  });
});
