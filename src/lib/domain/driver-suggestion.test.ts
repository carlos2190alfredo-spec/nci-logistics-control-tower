import { describe, expect, it } from "vitest";
import { DISQUALIFIED_PREFIX, latestSuggestion, pendingSuggestion } from "@/lib/domain/driver-suggestion";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "r1", rank: 1, status: "GENERATED", driverId: "d1" as string | null, recommendationTitle: "Conductor Ana — Score 80",
  createdAt: new Date("2026-01-01T00:00:00Z"), ...overrides,
});

describe("sugerencia de conductor vigente", () => {
  it("manda la primera de la última generación", () => {
    const newer = row({ id: "r3", status: "DISMISSED", createdAt: new Date("2026-02-01T00:00:00Z") });
    expect(latestSuggestion([row(), newer, row({ id: "r2", rank: 2 })])?.id).toBe("r3");
    // La última ya está resuelta: la anterior no vuelve a quedar pendiente.
    expect(pendingSuggestion([row(), newer])).toBeNull();
  });

  it("solo queda pendiente si propone a alguien que sí podía asignarse", () => {
    expect(pendingSuggestion([row()])?.driverId).toBe("d1");
    expect(pendingSuggestion([])).toBeNull();
    expect(pendingSuggestion([row({ driverId: null })])).toBeNull();
    expect(pendingSuggestion([row({ recommendationTitle: `${DISQUALIFIED_PREFIX}Ana` })])).toBeNull();
    for (const status of ["ACCEPTED", "DISMISSED", "OVERRIDDEN"]) expect(pendingSuggestion([row({ status })])).toBeNull();
  });
});
