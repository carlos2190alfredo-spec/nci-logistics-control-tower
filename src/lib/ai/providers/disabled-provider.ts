import type { IAiProvider, AiProviderStatus, AiCompletionRequest, AiCompletionResult } from "./provider-types";

export class DisabledAiProvider implements IAiProvider {
  getStatus(): AiProviderStatus {
    return {
      provider: "disabled",
      available: false,
      reason: "IA desactivada para esta empresa",
    };
  }

  async complete(_request: AiCompletionRequest): Promise<AiCompletionResult> {
    return {
      provider: "disabled",
      content: "La funcionalidad de IA está desactivada. Active la IA en la configuración de la empresa para obtener análisis avanzados.",
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      durationMs: 0,
      fallbackUsed: false,
      model: "disabled",
    };
  }
}
