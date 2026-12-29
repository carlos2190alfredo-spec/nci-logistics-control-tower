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

// Una sola respuesta para «es de la plataforma» y «está en otra empresa»: cuál de las dos es no le toca saberlo a
// esta empresa. El motivo queda en el registro interno.
const ASK_SUPPORT = "Pida el reinicio al soporte de NCI.";

export const MFA_RESET_MESSAGES: Record<MfaResetDenial, string> = {
  SELF: "No puede reiniciar su propia verificación en dos pasos desde aquí. Hágalo en Seguridad de la cuenta.",
  PLATFORM_ACCOUNT: ASK_SUPPORT,
  SHARED_ACCOUNT: ASK_SUPPORT,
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
  // La misma jerarquía que al editar usuarios: sobre quien tiene un rol que usted no puede dar, no actúa. Va primero y
  // mira solo ESTA empresa: así un propietario recibe siempre el mismo aviso, esté o no en otra.
  if (target.teamMemberships.some((membership) => membership.tenantId === tenantId && !canGrantRole(actor.role, membership.role))) {
    return "OWNER_PROTECTED";
  }
  if (target.platformRole) return "PLATFORM_ACCOUNT";
  const memberships = [...target.teamMemberships, ...target.customerMemberships];
  if (memberships.some((membership) => membership.tenantId !== tenantId)) return "SHARED_ACCOUNT";
  return null;
}
