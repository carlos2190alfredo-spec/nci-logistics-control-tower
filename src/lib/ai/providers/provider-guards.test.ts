import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiProvider } from "./provider-factory";
import { DeepSeekProvider } from "./deepseek-provider";

afterEach(() => vi.unstubAllEnvs());

const configured = () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AI_PROVIDER", "auto");
  vi.stubEnv("DEEPSEEK_API_KEY", "clave-falsa-de-prueba");
};

describe("freno de la IA externa", () => {
  it("sin revisión legal no se usa, aunque haya clave y permiso", () => {
    configured();
    expect(createAiProvider(true, true).getStatus().provider).toBe("rules");
  });

  it("con revisión legal aprobada sigue exigiendo el permiso de la empresa", () => {
    configured();
    vi.stubEnv("AI_EXTERNAL_LEGAL_REVIEW", "approved");
    expect(createAiProvider(true, false).getStatus().provider).toBe("rules");
    expect(createAiProvider(true, true).getStatus().provider).toBe("deepseek");
  });

  it("no reintenta por su cuenta (INT-05)", () => {
    const provider = new DeepSeekProvider({
      apiKey: "clave-falsa-de-prueba", baseUrl: "https://example.invalid", model: "m", timeoutMs: 1000, maxOutputTokens: 10,
    } as ConstructorParameters<typeof DeepSeekProvider>[0]);
    expect((provider as unknown as { client: { maxRetries: number } }).client.maxRetries).toBe(0);
  });
});
