/**
 * Consentimiento de la empresa para enviar datos a un proveedor externo de IA (ADR-061, INT-02, Ley 81).
 *
 * El interruptor «Motor IA» (`TenantAiSetting.enabled`) solo enciende las reglas locales y el copiloto. Enviar datos
 * a un tercero (DeepSeek) exige además este consentimiento, que lo concede el PROPIETARIO por separado, con el
 * proveedor, los datos y el país a la vista. Se guarda en `TenantAiSetting.config` (JSON, sin migración).
 */

export const EXTERNAL_AI_PROVIDER = "DeepSeek";
export const EXTERNAL_AI_PROVIDER_COUNTRY = "China";
/** Sube cuando cambia el proveedor, los datos enviados o el texto: los consentimientos viejos dejan de valer. */
export const EXTERNAL_AI_CONSENT_VERSION = 2;

/**
 * Freno de plataforma: hasta que exista revisión legal (Ley 81) nadie puede usar ni autorizar la IA externa, aunque
 * haya clave configurada. Solo se enciende con `AI_EXTERNAL_LEGAL_REVIEW=approved` (ADR-068).
 */
export function isExternalAiAllowed(): boolean {
  return process.env.AI_EXTERNAL_LEGAL_REVIEW === "approved";
}

export type ExternalAiConsent = {
  version: number;
  grantedAt: string;
  grantedByUserId: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readExternalAiConsent(
  config: unknown,
): ExternalAiConsent | null {
  if (!isRecord(config)) return null;
  const raw = config.externalAiConsent;
  if (!isRecord(raw)) return null;
  const { version, grantedAt, grantedByUserId } = raw;
  if (version !== EXTERNAL_AI_CONSENT_VERSION) return null;
  if (typeof grantedAt !== "string" || Number.isNaN(Date.parse(grantedAt)))
    return null;
  if (typeof grantedByUserId !== "string" || grantedByUserId.length === 0)
    return null;
  return { version, grantedAt, grantedByUserId };
}

export function hasExternalAiConsent(config: unknown): boolean {
  return readExternalAiConsent(config) !== null;
}

export function withExternalAiConsent(
  config: unknown,
  grantedByUserId: string,
  now: Date = new Date(),
): Record<string, unknown> {
  const base = isRecord(config) ? config : {};
  const consent: ExternalAiConsent = {
    version: EXTERNAL_AI_CONSENT_VERSION,
    grantedAt: now.toISOString(),
    grantedByUserId,
  };
  return { ...base, externalAiConsent: consent };
}

export function withoutExternalAiConsent(
  config: unknown,
): Record<string, unknown> {
  const base = isRecord(config) ? { ...config } : {};
  delete base.externalAiConsent;
  return base;
}
