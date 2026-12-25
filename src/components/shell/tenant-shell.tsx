import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import type { TenantRole } from "@/generated/prisma";
import { tenantRoleLabel } from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";

/**
 * Shell del centro de control para las pantallas de administración (ADR-080): mismo menú, marca y etiqueta de rol
 * que el resto del tenant. El tenant y el rol llegan ya verificados en el servidor por cada página.
 */
export function TenantShell({
  tenant,
  userName,
  role,
  children,
}: {
  tenant: { slug: string; name: string };
  userName: string;
  role: TenantRole;
  children: ReactNode;
}) {
  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenant.slug, role)}
      user={{ name: userName, role: tenantRoleLabel[role] }}
    >
      {children}
    </AppShell>
  );
}
