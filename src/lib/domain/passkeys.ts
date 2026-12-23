/**
 * Reglas puras de las llaves de acceso (ADR-074, MFA-VULN-008). Sin base de datos ni `process.env`.
 * La llave es un segundo factor ADICIONAL al código TOTP: sin TOTP activo no se puede registrar ninguna.
 */

export const PASSKEY_MAX_PER_USER = 10;
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const PASSKEY_NAME_MAX = 60;

/** Nombre que la persona ve en el aviso de su teléfono o llavero. */
export const PASSKEY_RP_NAME = "NCI Logistics Control Tower";

/**
 * Dominio y origen que valida WebAuthn, a partir de la URL pública configurada. NUNCA de la cabecera Host de la
 * petición: la fijaría quien la envía. Cambiar de dominio invalida las llaves registradas.
 */
export function relyingParty(appBaseUrl: string): { rpID: string; origin: string } {
  const url = new URL(appBaseUrl);
  return { rpID: url.hostname, origin: url.origin };
}

/** Nombre visible de la llave; `null` si no sirve. */
export function normalizePasskeyName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  return name.length >= 1 && name.length <= PASSKEY_NAME_MAX ? name : null;
}
