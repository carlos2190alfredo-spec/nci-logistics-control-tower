import { describe, expect, it } from "vitest";
import {
  EXTERNAL_AI_CONSENT_VERSION,
  hasExternalAiConsent,
  readExternalAiConsent,
  withExternalAiConsent,
  withoutExternalAiConsent,
} from "./external-consent";

describe("consentimiento de IA externa (INT-02)", () => {
  it("sin configuración o con basura no hay consentimiento", () => {
    for (const config of [
      undefined,
      null,
      {},
      [],
      "x",
      5,
      { externalAiConsent: true },
      { externalAiConsent: {} },
    ]) {
      expect(hasExternalAiConsent(config)).toBe(false);
    }
  });

  it("conceder y leer", () => {
    const config = withExternalAiConsent(
      { other: 1 },
      "user-1",
      new Date("2026-12-11T10:00:00Z"),
    );
    expect(config.other).toBe(1);
    expect(readExternalAiConsent(config)).toEqual({
      version: EXTERNAL_AI_CONSENT_VERSION,
      grantedAt: "2026-12-11T10:00:00.000Z",
      grantedByUserId: "user-1",
    });
  });

  it("un consentimiento de otra versión no vale", () => {
    expect(
      hasExternalAiConsent({
        externalAiConsent: {
          version: 0,
          grantedAt: "2026-01-01T00:00:00Z",
          grantedByUserId: "u",
        },
      }),
    ).toBe(false);
  });

  it("sin fecha válida o sin quien lo dio no vale", () => {
    const base = { version: EXTERNAL_AI_CONSENT_VERSION };
    expect(
      hasExternalAiConsent({
        externalAiConsent: { ...base, grantedAt: "ayer", grantedByUserId: "u" },
      }),
    ).toBe(false);
    expect(
      hasExternalAiConsent({
        externalAiConsent: {
          ...base,
          grantedAt: "2026-01-01T00:00:00Z",
          grantedByUserId: "",
        },
      }),
    ).toBe(false);
  });

  it("retirar lo quita y conserva el resto", () => {
    const granted = withExternalAiConsent({ other: 1 }, "user-1");
    const revoked = withoutExternalAiConsent(granted);
    expect(hasExternalAiConsent(revoked)).toBe(false);
    expect(revoked.other).toBe(1);
  });
});
