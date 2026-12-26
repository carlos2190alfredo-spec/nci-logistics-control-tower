import { requiresMfaForRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { userHasMfaActive } from "@/lib/server/mfa";
import { tenantHomePath } from "@/lib/domain/tenant-permissions";

/**
 * Pantalla de inicio de una persona con sesión: la usan el acceso y el arranque de la app instalada (`/inicio`).
 * `next` es la ruta segura a la que volver (una invitación), ya validada con `safeNextPath`.
 */
export async function resolveHomePath(userId: string, next: string | null = null): Promise<string> {
  const user = await getDb().user.findUnique({
    where: { id: userId },
    include: {
      tenantMemberships: { where: { active: true }, include: { tenant: true } },
      customerMemberships: {
        where: { active: true },
        include: { customerAccount: { include: { tenant: true } } },
      },
    },
  });
  if (!user) return "/login";

  if ((await requiresMfaForRole(user.id)) && !(await userHasMfaActive(user.id))) return "/account/security/mfa/setup";
  if (next) return next;
  if (user.platformRole) return "/platform";

  // Cada rol aterriza en su inicio: el conductor en su app, no en el centro de control.
  const firstMembership = user.tenantMemberships[0];
  if (firstMembership) return tenantHomePath(firstMembership.tenant.slug, firstMembership.role);

  const firstCustomerTenant = user.customerMemberships[0]?.customerAccount.tenant.slug;
  return firstCustomerTenant ? `/t/${firstCustomerTenant}/portal` : "/login";
}
