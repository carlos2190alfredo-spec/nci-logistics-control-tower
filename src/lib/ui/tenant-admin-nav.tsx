import { Bot, Brain, ClipboardList, Gauge, LayoutDashboard, Link2, Mail, MessageSquare, Shield, Users } from "lucide-react";
import type { ShellNavGroup, ShellNavItem } from "@/components/shell/shell-chrome";
import type { TenantRole } from "@/generated/prisma";
import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";

// Cada lista repite la que exige su página en el servidor (`requireTenantRole`); `tenant-nav.test.ts` las compara.
// El menú no concede nada: quien autoriza sigue siendo la página (ADR-080).
const ACCOUNT_ADMINS: readonly TenantRole[] = ["TENANT_OWNER", "TENANT_ADMIN"];
const INTELLIGENCE_ROLES: readonly TenantRole[] = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER"];

/**
 * Secciones de administración del menú único del tenant (ADR-080): solo salen las que el rol ya puede abrir.
 * «Conductores» no se repite aquí: está en «Flota y conductores».
 */
export function getTenantAdminNavGroups(tenantSlug: string, role: TenantRole): ShellNavGroup[] {
  const base = `/t/${tenantSlug}/admin`;
  const only = (roles: readonly TenantRole[], ...items: ShellNavItem[]) => (roles.includes(role) ? items : []);

  return [
    {
      title: "Administración",
      items: only(
        ACCOUNT_ADMINS,
        { label: "Panel de administración", href: base, icon: <LayoutDashboard />, exact: true },
        { label: "Usuarios", href: `${base}/users`, icon: <Users /> },
        { label: "Invitaciones", href: `${base}/invitations`, icon: <Mail /> },
        { label: "Seguridad de la empresa", href: `${base}/security`, icon: <Shield /> },
        { label: "Auditoría", href: `${base}/activity`, icon: <ClipboardList /> },
        ...(INTEGRATIONS_AVAILABLE ? [{ label: "Integraciones", href: `${base}/integrations`, icon: <Link2 /> }] : []),
      ),
    },
    {
      title: "Inteligencia",
      items: only(
        INTELLIGENCE_ROLES,
        { label: "Copiloto IA", href: `${base}/operations-copilot`, icon: <Bot /> },
        { label: "Operaciones IA", href: `${base}/operations-insights`, icon: <Gauge /> },
        { label: "Recomendaciones", href: `${base}/recommendations`, icon: <Brain /> },
        { label: "Feedback", href: `${base}/feedback`, icon: <MessageSquare /> },
      ),
    },
  ].filter((group) => group.items.length > 0);
}
