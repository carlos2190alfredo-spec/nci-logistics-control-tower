import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import {
  Activity,
  AlertTriangle,
  Brain,
  Building2,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Link2,
  MessageSquare,
  PlusCircle,
  ScrollText,
  Settings,
} from "lucide-react";

export const platformRoleLabel = {
  PLATFORM_SUPER_ADMIN: "Super administrador",
  PLATFORM_SUPPORT: "Soporte de plataforma",
} as const;

export function getPlatformNavGroups() {
  return [
    {
      items: [{ label: "Resumen", href: "/platform", icon: <LayoutDashboard />, exact: true }],
    },
    {
      title: "Gestión",
      items: [
        { label: "Empresas", href: "/platform/tenants", icon: <Building2 /> },
        { label: "Crear empresa", href: "/platform/tenants/new", icon: <PlusCircle /> },
        { label: "Cuentas", href: "/platform/accounts", icon: <KeyRound /> },
        { label: "Planes", href: "/platform/plans", icon: <Settings /> },
        { label: "Textos legales", href: "/platform/legal", icon: <ScrollText /> },
        { label: "Soporte auditado", href: "/platform#soporte", icon: <LifeBuoy /> },
      ],
    },
    {
      title: "Inteligencia",
      items: [
        { label: "Feedback", href: "/platform/feedback", icon: <MessageSquare /> },
        { label: "Recomendaciones IA", href: "/platform/recommendations", icon: <Brain /> },
        { label: "Errores", href: "/platform/errors", icon: <AlertTriangle /> },
      ],
    },
    ...(INTEGRATIONS_AVAILABLE
      ? [{ title: "Integraciones", items: [{ label: "Conectores", href: "/platform/integrations", icon: <Link2 /> }] }]
      : []),
    {
      title: "Operaciones",
      items: [
        { label: "Estado del sistema", href: "/platform/system-status", icon: <Activity /> },
      ],
    },
  ];
}
