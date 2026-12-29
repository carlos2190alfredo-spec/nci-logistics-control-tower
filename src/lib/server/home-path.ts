import { requiresMfaForRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { userHasMfaActive } from "@/lib/server/mfa";
import { tenantHomePath } from "@/lib/domain/tenant-permissions";

/** Pantalla que explica por qué no hay ninguna empresa a la que entrar. */
export const NO_ACCESS_PATH = "/sin-acceso";

/**
 * Pantalla de inicio de una persona con sesión: la usan el acceso y el arranque de la app instalada (`/inicio`).
 * `next` es la ruta segura a la que volver (una invitación), ya validada con `safeNextPath`.
 *
 * Solo cuentan las empresas ACTIVAS: con una suspendida y otra activa se cae en la activa.
 */
export async function resolveHomePath(userId: string, next: string | null = null): Promise<string> {
  const user = await getDb().user.findUnique({
    where: { id: userId },
    include: {
      tenantMemberships: { where: { active: true }, include: { tenant: true }, orderBy: { createdAt: "asc" } },
      customerMemberships: {
        where: { active: true },
        include: { customerAccount: { include: { tenant: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!user) return "/login";

  if ((await requiresMfaForRole(user.id)) && !(await userHasMfaActive(user.id))) return "/account/security/mfa/setup";
  if (next) return next;
  if (user.platformRole) return "/platform";

  // Cada rol aterriza en su inicio: el conductor en su app, no en el centro de control.
  const team = user.tenantMemberships.find((membership) => membership.tenant.status === "ACTIVE");
  if (team) return tenantHomePath(team.tenant.slug, team.role);

  const portal = user.customerMemberships.find((membership) => membership.customerAccount.tenant.status === "ACTIVE");
  return portal ? `/t/${portal.customerAccount.tenant.slug}/portal` : NO_ACCESS_PATH;
}
