import { Bot, Brain, ClipboardList, Gauge, LayoutDashboard, Link2, Mail, MessageSquare, Shield, Users } from "lucide-react";
import type { ShellNavGroup, ShellNavItem } from "@/components/shell/shell-chrome";
import type { TenantRole } from "@/generated/prisma";
import { hasPermission, type TenantPermission } from "@/lib/domain/tenant-permissions";
import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";

/**
 * Secciones de administración del menú único del tenant (ADR-080): cada enlace sale con el mismo permiso que
 * exige su página (AUTZ-07). El menú no concede nada: quien autoriza sigue siendo la página.
 * «Conductores» no se repite aquí: está en «Flota y conductores».
 */
export function getTenantAdminNavGroups(tenantSlug: string, role: TenantRole): ShellNavGroup[] {
  const base = `/t/${tenantSlug}/admin`;
  const when = (permission: TenantPermission, item: ShellNavItem) => (hasPermission(role, permission) ? [item] : []);

  return [
    {
      title: "Administración",
      items: [
        ...when("tenant.admin.view", { label: "Panel de administración", href: base, icon: <LayoutDashboard />, exact: true }),
        ...when("tenant.users.view", { label: "Usuarios", href: `${base}/users`, icon: <Users /> }),
        ...when("tenant.users.invite", { label: "Invitaciones", href: `${base}/invitations`, icon: <Mail /> }),
        ...when("tenant.security.view", { label: "Seguridad de la empresa", href: `${base}/security`, icon: <Shield /> }),
        ...when("tenant.activity.view", { label: "Auditoría", href: `${base}/activity`, icon: <ClipboardList /> }),
        ...(INTEGRATIONS_AVAILABLE ? when("tenant.integrations.view", { label: "Integraciones", href: `${base}/integrations`, icon: <Link2 /> }) : []),
      ],
    },
    {
      title: "Inteligencia",
      items: [
        ...when("tenant.copilot.use", { label: "Copiloto IA", href: `${base}/operations-copilot`, icon: <Bot /> }),
        ...when("tenant.insights.view", { label: "Operaciones IA", href: `${base}/operations-insights`, icon: <Gauge /> }),
        ...when("tenant.recommendations.view", { label: "Recomendaciones", href: `${base}/recommendations`, icon: <Brain /> }),
        ...when("tenant.feedback.view", { label: "Feedback", href: `${base}/feedback`, icon: <MessageSquare /> }),
      ],
    },
  ].filter((group) => group.items.length > 0);
}
