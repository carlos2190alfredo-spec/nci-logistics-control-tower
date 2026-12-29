import { Bell, Contact, FileText, Home, PlusCircle, Route, TriangleAlert } from "lucide-react";
import type { ShellNavGroup } from "@/components/shell/shell-chrome";

/**
 * Menú del portal del cliente. Cada sección es un ancla de la página principal. `tabLabel` la pone en la barra inferior
 * del teléfono (ADR-080), donde caben cuatro: quien puede pedir servicios ve «Solicitar»; quien solo consulta,
 * «Incidencias».
 */
export function portalNavGroups(tenantSlug: string, canRequest: boolean): ShellNavGroup[] {
  const basePath = `/t/${tenantSlug}/portal`;
  return [
    {
      items: [{ label: "Inicio", href: basePath, icon: <Home />, exact: true, tabLabel: "Inicio" }],
    },
    {
      title: "Servicios",
      items: [
        ...(canRequest
          ? [{ label: "Solicitar servicio", href: `${basePath}#solicitar`, icon: <PlusCircle />, tabLabel: "Solicitar" }]
          : []),
        { label: "Mis servicios", href: `${basePath}#servicios`, icon: <Route />, tabLabel: "Servicios" },
        {
          label: "Incidencias",
          href: `${basePath}#incidencias`,
          icon: <TriangleAlert />,
          tabLabel: canRequest ? undefined : "Incidencias",
        },
        { label: "Documentos", href: `${basePath}#documentos`, icon: <FileText />, tabLabel: "Documentos" },
        { label: "Avisos", href: `${basePath}#avisos`, icon: <Bell /> },
        { label: "Contactos", href: `${basePath}#contactos`, icon: <Contact /> },
      ],
    },
  ];
}
