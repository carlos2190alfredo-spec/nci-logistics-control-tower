/**
 * Quién puede reiniciar la verificación en dos pasos de otra persona desde una empresa. Reiniciarla es la vía típica
 * para robar una cuenta (con la contraseña basta para registrar otro teléfono), así que una empresa solo puede hacerlo
 * sobre quien le pertenece ÚNICAMENTE a ella. Puro, sin base de datos: se prueba como `membership-rules.ts`.
 *
 * La plataforma (super administrador) puede con cualquiera salvo consigo mismo y no pasa por aquí.
 */
import type { PlatformRole, TenantRole } from "@/generated/prisma";
import { canGrantRole } from "@/lib/server/membership-rules";

export type MfaResetDenial = "SELF" | "PLATFORM_ACCOUNT" | "SHARED_ACCOUNT" | "OWNER_PROTECTED";

export const MFA_RESET_MESSAGES: Record<MfaResetDenial, string> = {
  SELF: "No puede reiniciar su propia verificación en dos pasos desde aquí. Hágalo en Seguridad de la cuenta.",
  PLATFORM_ACCOUNT: "Esa cuenta es del personal de la plataforma. Pida el reinicio al soporte de NCI.",
  SHARED_ACCOUNT: "Esa cuenta también pertenece a otra empresa. Pida el reinicio al soporte de NCI.",
  OWNER_PROTECTED: "Solo un propietario puede reiniciar la verificación de otro propietario.",
};

export type MfaResetTarget = {
  userId: string;
  platformRole: PlatformRole | null;
  /** TODAS las membresías de equipo de la persona, activas o no, de cualquier empresa. */
  teamMemberships: { tenantId: string; role: TenantRole }[];
  /** TODAS sus membresías de portal, activas o no, de cualquier empresa. */
  customerMemberships: { tenantId: string }[];
};

/** `null`: se puede. La empresa y el rol de quien actúa salen de la sesión, nunca del formulario. */
export function evaluateCompanyMfaReset(input: {
  actor: { userId: string; role: TenantRole };
  tenantId: string;
  target: MfaResetTarget;
}): MfaResetDenial | null {
  const { actor, tenantId, target } = input;
  if (target.userId === actor.userId) return "SELF";
  if (target.platformRole) return "PLATFORM_ACCOUNT";
  const memberships = [...target.teamMemberships, ...target.customerMemberships];
  if (memberships.some((membership) => membership.tenantId !== tenantId)) return "SHARED_ACCOUNT";
  // La misma jerarquía que al editar usuarios: sobre quien tiene un rol que usted no puede dar, no actúa.
  if (target.teamMemberships.some((membership) => !canGrantRole(actor.role, membership.role))) return "OWNER_PROTECTED";
  return null;
}
