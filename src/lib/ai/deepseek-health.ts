import { isDeepSeekConfigured, getDeepSeekConfig } from "./deepseek-config";
import { createAiProvider } from "./providers/provider-factory";

export interface DeepSeekHealthStatus {
  configured: boolean;
  model: string | null;
  baseUrl: string | null;
  provider: string;
  available: boolean;
  timeoutMs: number | null;
  maxOutputTokens: number | null;
}

export function getDeepSeekHealthStatus(tenantAiEnabled = true, externalAiConsent = false): DeepSeekHealthStatus {
  const config = getDeepSeekConfig();
  const provider = createAiProvider(tenantAiEnabled, externalAiConsent);
  const status = provider.getStatus();

  return {
    configured: isDeepSeekConfigured(),
    model: config?.model ?? null,
    baseUrl: config ? config.baseUrl : null,
    provider: status.provider,
    available: status.available,
    timeoutMs: config?.timeoutMs ?? null,
    maxOutputTokens: config?.maxOutputTokens ?? null,
  };
}
