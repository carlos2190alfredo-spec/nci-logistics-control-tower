/**
 * Correo de soporte de una empresa (ADR-061, INT-11). Archivo SIN "use server".
 *
 * Antes de este arreglo cada empresa nueva nacía con `soporte@nci.local`, una dirección inexistente: los avisos de
 * solicitudes, asignaciones y POD se perdían y el portal enseñaba un contacto falso. Ese valor (y el respaldo
 * `operaciones@nci.local`) cuentan ahora como «sin configurar»: no se envía nada hacia ellos.
 */

const UNCONFIGURED = new Set(["soporte@nci.local", "operaciones@nci.local"]);
const SIMPLE_EMAIL =
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

export function isUnconfiguredSupportMail(
  value: string | null | undefined,
): boolean {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized.length === 0 || UNCONFIGURED.has(normalized);
}

/** Correo plausible escrito por una persona (no prueba que exista; eso lo dice el primer envío). */
export function isValidSupportMail(value: string): boolean {
  const normalized = value.trim();
  return (
    normalized.length <= 200 &&
    SIMPLE_EMAIL.test(normalized) &&
    !isUnconfiguredSupportMail(normalized)
  );
}

/** Destinatario de los avisos de operaciones, o `null` si la empresa aún no configuró el suyo. */
export function operationsMailRecipient(
  supportMail: string | null | undefined,
): string | null {
  return isUnconfiguredSupportMail(supportMail)
    ? null
    : (supportMail as string).trim();
}

/** Correo con el que nace una empresa nueva: el de contacto si lo dieron; si no, el del propietario. */
export function initialSupportMail(input: {
  contactEmail?: string | null;
  ownerEmail: string;
}): string {
  const contact = (input.contactEmail ?? "").trim().toLowerCase();
  return isValidSupportMail(contact)
    ? contact
    : input.ownerEmail.trim().toLowerCase();
}
