import type { ReactNode } from "react";
import { GenericOfflineProvider } from "@/components/offline/generic-offline-provider";
import { SupportSessionBanner } from "@/components/support/support-session-banner";
import { TenantModulesProvider } from "@/components/shell/tenant-modules";
import { requireTenantAccess } from "@/lib/server/auth";
import { getModuleAccess } from "@/lib/server/modules";
import { getActiveSupportSession } from "@/lib/server/support-data";

/**
 * Layout raíz del tenant. Monta el `GenericOfflineProvider` para que TODA
 * página bajo `/t/[tenantSlug]/**` disponga de la cola offline genérica.
 * También muestra un banner visible cuando hay una sesión de soporte activa
 * (modo soporte auditado con salida visible y cierre auditado).
 *
 * El `owner` (userId, tenantId, tenantSlug) se resuelve en el servidor a
 * partir de la sesión — nunca se confía en un valor del cliente.
 */
type Props = {
  children: ReactNode;
  params: Promise<{ tenantSlug: string }>;
};

export default async function TenantLayout(props: Props) {
  const { tenantSlug } = await props.params;
  const { user, tenant, hasPortalAccess } = await requireTenantAccess(tenantSlug);
  const [support, modules] = await Promise.all([getActiveSupportSession(tenant.id), getModuleAccess(tenant.id)]);

  return (
    <GenericOfflineProvider
      owner={{ userId: user.id, tenantId: tenant.id, tenantSlug: tenant.slug }}
    >
      <TenantModulesProvider enabled={modules.enabled} notInPlan={modules.notInPlan} portalAccess={hasPortalAccess}>
        {support ? <SupportSessionBanner support={support} /> : null}
        {props.children}
      </TenantModulesProvider>
    </GenericOfflineProvider>
  );
}
