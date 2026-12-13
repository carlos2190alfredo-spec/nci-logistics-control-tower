import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import {
  ArrowLeft,
  Bot,
  Brain,
  ClipboardList,
  Gauge,
  LayoutDashboard,
  Link2,
  Mail,
  MessageSquare,
  Shield,
  Truck,
  Users,
} from "lucide-react";

export function getTenantAdminNavGroups(tenantSlug: string) {
  const base = `/t/${tenantSlug}/admin`;
  return [
    {
      // Una sola salida clara hacia el menú operativo (ADR-056): administración tiene su propio menú.
      items: [
        { label: "Volver al centro de control", href: `/t/${tenantSlug}`, icon: <ArrowLeft />, exact: true },
        { label: "Resumen", href: base, icon: <LayoutDashboard />, exact: true },
      ],
    },
    {
      title: "Personas",
      items: [
        { label: "Usuarios", href: `${base}/users`, icon: <Users /> },
        { label: "Conductores", href: `${base}/drivers`, icon: <Truck /> },
        { label: "Invitaciones", href: `${base}/invitations`, icon: <Mail /> },
      ],
    },
    {
      title: "Configuración",
      items: [
        ...(INTEGRATIONS_AVAILABLE ? [{ label: "Integraciones", href: `${base}/integrations`, icon: <Link2 /> }] : []),
        { label: "Seguridad", href: `${base}/security`, icon: <Shield /> },
      ],
    },
    {
      title: "Inteligencia",
      items: [
        { label: "Copiloto IA", href: `${base}/operations-copilot`, icon: <Bot /> },
        { label: "Operaciones IA", href: `${base}/operations-insights`, icon: <Gauge /> },
        { label: "Feedback", href: `${base}/feedback`, icon: <MessageSquare /> },
        { label: "Recomendaciones", href: `${base}/recommendations`, icon: <Brain /> },
        { label: "Actividad", href: `${base}/activity`, icon: <ClipboardList /> },
      ],
    },
  ];
}
