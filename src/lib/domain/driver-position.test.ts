import { describe, expect, it } from "vitest";
import {
  hasActiveConsent,
  LOCATION_CONSENT_VERSION,
  normalizePosition,
  POSITION_RETENTION_DAYS,
  positionRetentionCutoff,
} from "@/lib/domain/driver-position";

const NOW = new Date("2026-12-04T12:00:00Z");
const QUEUED = new Date("2026-12-04T11:59:30Z");
const good = { latitude: 8.983333, longitude: -79.516667, accuracyM: 12.4, capturedAt: "2026-12-04T11:59:25Z" };

describe("posición del conductor al cambiar de estado (ADR-044)", () => {
  it("acepta una lectura válida y la minimiza a 5 decimales y precisión entera", () => {
    const result = normalizePosition(good, { clientQueuedAt: QUEUED, now: NOW });
    expect(result).toEqual({
      latitude: 8.98333,
      longitude: -79.51667,
      accuracyM: 12,
      capturedAt: new Date("2026-12-04T11:59:25Z"),
    });
  });

  it("sin lectura no hay posición (y el cambio de estado sigue su curso)", () => {
    expect(normalizePosition(null, { clientQueuedAt: QUEUED, now: NOW })).toBeNull();
    expect(normalizePosition(undefined, { clientQueuedAt: QUEUED, now: NOW })).toBeNull();
  });

  it.each([
    ["latitud fuera de rango", { ...good, latitude: 90.0001 }],
    ["longitud fuera de rango", { ...good, longitude: -180.5 }],
    ["latitud NaN", { ...good, latitude: Number.NaN }],
    ["longitud infinita", { ...good, longitude: Number.POSITIVE_INFINITY }],
    ["precisión negativa", { ...good, accuracyM: -1 }],
    ["precisión absurda", { ...good, accuracyM: 100_001 }],
    ["hora ilegible", { ...good, capturedAt: "ayer" }],
    ["lectura del futuro", { ...good, capturedAt: "2026-12-04T12:05:00Z" }],
    ["lectura anterior a 10 min de la acción en cola", { ...good, capturedAt: "2026-12-04T11:40:00Z" }],
    ["lectura posterior a la acción en cola", { ...good, capturedAt: "2026-12-04T12:00:45Z" }],
  ])("descarta %s", (_name, input) => {
    expect(normalizePosition(input, { clientQueuedAt: QUEUED, now: NOW })).toBeNull();
  });

  it("descarta una lectura vieja aunque la hora de la cola (del teléfono) sea coherente con ella", () => {
    const oldQueued = new Date("2026-12-02T12:00:00Z");
    expect(normalizePosition({ ...good, capturedAt: "2026-12-02T11:59:00Z" }, { clientQueuedAt: oldQueued, now: NOW })).toBeNull();
  });

  it("acepta una lectura de la cola de un turno (dentro de 24 h del servidor)", () => {
    const queued = new Date("2026-12-03T20:00:00Z");
    expect(normalizePosition({ ...good, capturedAt: "2026-12-03T19:59:00Z" }, { clientQueuedAt: queued, now: NOW })).not.toBeNull();
  });

  it("acepta una lectura sin precisión", () => {
    const result = normalizePosition({ ...good, accuracyM: undefined }, { clientQueuedAt: QUEUED, now: NOW });
    expect(result?.accuracyM).toBeNull();
  });

  it("una acción sincronizada horas después sigue válida si la lectura es de cuando se puso en cola", () => {
    const later = new Date("2026-12-04T18:00:00Z");
    expect(normalizePosition(good, { clientQueuedAt: QUEUED, now: later })).not.toBeNull();
  });

  it("el consentimiento vale solo si existe, no está retirado y es de la versión vigente", () => {
    expect(hasActiveConsent(null)).toBe(false);
    expect(hasActiveConsent({ textVersion: LOCATION_CONSENT_VERSION, revokedAt: null })).toBe(true);
    expect(hasActiveConsent({ textVersion: LOCATION_CONSENT_VERSION, revokedAt: NOW })).toBe(false);
    expect(hasActiveConsent({ textVersion: "2025-vieja", revokedAt: null })).toBe(false);
  });

  it("la retención es de 90 días", () => {
    expect(POSITION_RETENTION_DAYS).toBe(90);
    expect(NOW.getTime() - positionRetentionCutoff(NOW).getTime()).toBe(90 * 24 * 3600 * 1000);
  });
});
