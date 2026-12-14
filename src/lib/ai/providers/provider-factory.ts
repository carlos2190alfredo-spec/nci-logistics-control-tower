import type { IAiProvider } from "./provider-types";
import { DisabledAiProvider } from "./disabled-provider";
import { RulesBasedAiProvider } from "./rules-provider";
import { DeepSeekProvider } from "./deepseek-provider";
import { getDeepSeekConfig } from "../deepseek-config";
import { isExternalAiAllowed } from "../external-consent";

export type AiProviderMode = "auto" | "disabled" | "rules" | "deepseek";

function getAiProviderMode(): AiProviderMode {
  const mode = process.env.AI_PROVIDER ?? "auto";
  if (mode === "disabled" || mode === "rules" || mode === "deepseek") return mode;
  return "auto";
}

/**
 * `externalAiConsent`: la empresa autorizó por separado el envío de datos a un tercero (INT-02). Sin él, aunque el
 * motor esté activo y haya clave configurada, nunca se instancia el proveedor externo: se usan las reglas locales.
 */
export function createAiProvider(tenantAiEnabled = true, externalAiConsent = false): IAiProvider {
  if (process.env.NODE_ENV === "test") {
    return new RulesBasedAiProvider();
  }

  const mode = getAiProviderMode();

  if (mode === "disabled" || !tenantAiEnabled) {
    return new DisabledAiProvider();
  }

  if (mode === "rules") {
    return new RulesBasedAiProvider();
  }

  if (!externalAiConsent || !isExternalAiAllowed()) {
    return new RulesBasedAiProvider();
  }

  if (mode === "deepseek") {
    const config = getDeepSeekConfig();
    if (!config) return new RulesBasedAiProvider();
    return new DeepSeekProvider(config);
  }

  const config = getDeepSeekConfig();
  if (config) {
    return new DeepSeekProvider(config);
  }

  return new RulesBasedAiProvider();
}

export function getProviderStatus(tenantAiEnabled = true, externalAiConsent = false) {
  const provider = createAiProvider(tenantAiEnabled, externalAiConsent);
  return provider.getStatus();
}
