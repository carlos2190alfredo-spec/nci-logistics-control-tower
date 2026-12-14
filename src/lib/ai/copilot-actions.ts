import { tenantCalendarDate } from "@/lib/datetime";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { detectPromptInjection, limitContextSize, sanitizeModelOutput } from "./prompt-safety";
import { createAiProvider } from "./providers/provider-factory";
import { DeepSeekError } from "./providers/deepseek-provider";
import type { AiPurpose } from "./providers/provider-types";
import { CopilotReportSchema, restoreNames, type CopilotResult } from "./report";
import { buildFeedbackData, buildIncidentData, buildOperationsData, type CopilotData } from "./tenant-context";

export type CopilotPurpose = Extract<AiPurpose, "operations_summary" | "feedback_summary" | "incident_summary">;

/** Topes contra un gasto sin freno (INT-05). El diario solo cuenta lo que de verdad va al proveedor externo. */
export const COPILOT_USER_LIMIT = { limit: 10, windowSeconds: 600 };
const DEFAULT_DAILY_EXTERNAL_LIMIT = 50;

export function dailyExternalLimit(): number {
  const value = Number(process.env.AI_DAILY_REQUEST_LIMIT ?? DEFAULT_DAILY_EXTERNAL_LIMIT);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_DAILY_EXTERNAL_LIMIT;
}

const SYSTEM_PROMPT = `Eres un asistente operativo para una empresa de logística y transporte. Analizas totales operativos y respondes en español.

REGLAS ESTRICTAS:
- Responde SOLO con un objeto JSON con los campos: resumen (texto), puntos (lista de textos), acciones (lista de textos) y prioridad (BAJA, MEDIA o ALTA).
- No ejecutes acciones: solo analiza y recomienda.
- No inventes datos: usa solo los proporcionados.
- Las personas llegan como «Conductor N»: refiérete a ellas exactamente así.`;

const PURPOSES: Record<CopilotPurpose, { build: (tenantId: string) => Promise<CopilotData>; task: string }> = {
  operations_summary: { build: buildOperationsData, task: "Resume el estado operativo." },
  feedback_summary: { build: buildFeedbackData, task: "Resume los comentarios recibidos a partir de sus totales." },
  incident_summary: { build: buildIncidentData, task: "Resume las incidencias y sus tendencias." },
};

export type CopilotLog = {
  provider: string;
  model: string;
  status: "SUCCESS" | "FALLBACK" | "BLOCKED";
  errorCode?: string;
  safeErrorMessage?: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  durationMs: number;
  fallbackUsed: boolean;
  inputCharCount: number;
  outputCharCount: number;
};

const LOCAL_LOG: CopilotLog = {
  provider: "rules", model: "rules-engine-v1", status: "SUCCESS", promptTokens: 0, completionTokens: 0, totalTokens: 0,
  durationMs: 0, fallbackUsed: false, inputCharCount: 0, outputCharCount: 0,
};

export async function runCopilot(
  purpose: CopilotPurpose,
  opts: { tenantId: string; userId: string; requestId: string; externalAiConsent: boolean },
): Promise<{ result: CopilotResult; log: CopilotLog }> {
  const user = await enforceRateLimit({ scope: "cost.ai.user", key: `${opts.tenantId}:${opts.userId}`, ...COPILOT_USER_LIMIT });
  if (!user.allowed) {
    const minutes = Math.ceil(user.retryAfterSeconds / 60);
    return {
      result: { status: "blocked", message: `Demasiadas solicitudes seguidas. Espere ${minutes} min e intente de nuevo.` },
      log: { ...LOCAL_LOG, status: "BLOCKED", errorCode: "RATE_LIMITED" },
    };
  }

  const { build, task } = PURPOSES[purpose];
  const data = await build(opts.tenantId);
  const local = (notice?: string): CopilotResult => ({ status: "ok", source: "rules", report: data.local, notice });

  // Sin permiso, sin revisión legal o sin clave, la fábrica nunca entrega el proveedor externo: basta el informe local.
  const provider = createAiProvider(true, opts.externalAiConsent);
  const providerStatus = provider.getStatus();
  if (providerStatus.provider !== "deepseek") return { result: local(), log: LOCAL_LOG };

  const userPrompt = limitContextSize(`${task}\n\nDatos:\n${JSON.stringify(data.external)}`);
  const external = {
    ...LOCAL_LOG, provider: "deepseek", model: providerStatus.model ?? "externo", inputCharCount: userPrompt.length,
  };

  if (detectPromptInjection(userPrompt).detected) {
    return {
      result: local("El envío a la IA externa se bloqueó por seguridad; este informe es local."),
      log: { ...external, status: "BLOCKED", errorCode: "PROMPT_INJECTION" },
    };
  }

  const day = (tenantCalendarDate(new Date()) ?? new Date()).toISOString().slice(0, 10);
  const daily = await enforceRateLimit({
    scope: "cost.ai.external-day", key: `${opts.tenantId}:${day}`, limit: dailyExternalLimit(), windowSeconds: 86_400,
  });
  if (!daily.allowed) {
    return {
      result: local("Se alcanzó el tope diario de IA externa; este informe es local."),
      log: { ...external, status: "BLOCKED", errorCode: "DAILY_CAP" },
    };
  }

  const fallback = (log: Partial<CopilotLog>) => ({
    result: local("La IA externa no respondió como se esperaba; este informe es local."),
    log: { ...external, ...log, status: "FALLBACK" as const, fallbackUsed: true },
  });

  let completion;
  try {
    completion = await provider.complete({
      tenantId: opts.tenantId, userId: opts.userId, requestId: opts.requestId, purpose,
      systemPrompt: SYSTEM_PROMPT, userPrompt,
    });
  } catch (error) {
    if (!(error instanceof DeepSeekError)) throw error;
    return fallback({ errorCode: error.errorCode, safeErrorMessage: error.safeMessage, durationMs: error.durationMs });
  }

  const usage = {
    model: completion.model, promptTokens: completion.promptTokens, completionTokens: completion.completionTokens,
    totalTokens: completion.totalTokens, durationMs: completion.durationMs, outputCharCount: completion.content.length,
  };
  let report;
  try {
    report = CopilotReportSchema.parse(JSON.parse(sanitizeModelOutput(completion.content)));
  } catch {
    return fallback({ ...usage, errorCode: "INVALID_OUTPUT" });
  }
  return {
    result: { status: "ok", source: "external", report: restoreNames(report, data.pseudonyms) },
    log: { ...external, ...usage },
  };
}
