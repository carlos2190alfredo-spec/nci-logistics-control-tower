import {
  Activity,
  Boxes,
  DollarSign,
  Flame,
  History,
  IdCard,
  Inbox,
  LayoutDashboard,
  ListChecks,
  LocateFixed,
  MapPin,
  PlusCircle,
  Receipt,
  Users,
  Monitor,
  Route,
  Settings,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  Truck,
  Wrench,
} from "lucide-react";
import type { ShellNavGroup, ShellNavItem } from "@/components/shell/shell-chrome";
import type { TenantRole } from "@/generated/prisma";
import { hasPermission, type TenantPermission } from "@/lib/domain/tenant-permissions";
import { getTenantAdminNavGroups } from "@/lib/ui/tenant-admin-nav";

/**
 * Navegacion unica del tenant (Fase 2, ADR-039): Hoy · Viajes · Clientes · Flota y
 * conductores · Dinero · Configuracion, mas las secciones de administracion para quien
 * puede abrirlas (ADR-080). La visibilidad de cada enlace operativo sale del mismo mapa
 * de permisos que protege las paginas en el servidor (`hasPermission`); la de
 * administracion, de la lista de roles de cada pagina. Los items con `module` se ocultan
 * en el cliente cuando el tenant tiene ese modulo opcional apagado (`ShellChrome`); el del portal (`portalOnly`)
 * solo se muestra a quien ademas es usuario del portal, porque al resto lo devuelve al inicio.
 */
export function getTenantNavGroups(tenantSlug: string, role: TenantRole): ShellNavGroup[] {
  const base = `/t/${tenantSlug}`;
  const can = (permission: TenantPermission) => hasPermission(role, permission);
  const canView = can("tenant.view");
  const when = (condition: boolean, ...items: ShellNavItem[]) => (condition ? items : []);

  const groups: ShellNavGroup[] = [
    {
      title: "Hoy",
      shortLabel: "Hoy",
      items: [
        ...when(
          canView,
          { label: "Resumen", href: base, icon: <LayoutDashboard />, exact: true },
          { label: "Solicitudes", href: `${base}/requests`, icon: <Inbox /> },
          { label: "Incidencias", href: `${base}/incidents`, icon: <TriangleAlert /> },
        ),
      ],
    },
    {
      title: "Viajes",
      shortLabel: "Viajes",
      items: [
        ...when(
          canView,
          { label: "Viajes activos", href: `${base}/trips`, icon: <Route />, exact: true },
        ),
        ...when(can("tenant.trips.create"), { label: "Nuevo viaje", href: `${base}/trips/new`, icon: <PlusCircle /> }),
        ...when(can("tenant.livePosition.view"), { label: "Ubicación en vivo", href: `${base}/live`, icon: <LocateFixed />, module: "live_position" }),
        ...when(can("tenant.containers.view"), { label: "Contenedores", href: `${base}/containers`, icon: <Boxes />, module: "containers" }),
        ...when(can("tenant.hazmat.view"), { label: "Combustible / Hazmat", href: `${base}/hazmat`, icon: <Flame />, module: "hazmat" }),
        ...when(canView, { label: "Historial", href: `${base}/history`, icon: <History /> }),
      ],
    },
    {
      title: "Clientes",
      shortLabel: "Clientes",
      items: [
        ...when(can("tenant.catalogs.view"), { label: "Clientes", href: `${base}/customers`, icon: <Users /> }),
        ...when(canView, { label: "Portal cliente", href: `${base}/portal`, icon: <Monitor />, portalOnly: true }),
      ],
    },
    {
      title: "Flota y conductores",
      shortLabel: "Flota",
      items: [
        ...when(can("tenant.catalogs.view"), { label: "Flota", href: `${base}/fleet`, icon: <Truck /> }),
        ...when(can("tenant.drivers.view"), { label: "Conductores", href: `${base}/admin/drivers`, icon: <IdCard /> }),
        ...when(can("tenant.maintenance.view"), { label: "Mantenimiento", href: `${base}/maintenance`, icon: <Wrench />, module: "maintenance" }),
        ...when(can("tenant.compliance.view"), { label: "Cumplimiento", href: `${base}/compliance`, icon: <ShieldCheck />, module: "compliance" }),
        ...when(can("tenant.driverApp.use"), { label: "App del conductor", href: `${base}/driver`, icon: <Smartphone /> }),
      ],
    },
    {
      title: "Dinero",
      items: [
        ...when(
          can("tenant.finance.view"),
          { label: "Rentabilidad", href: `${base}/finance`, icon: <DollarSign />, module: "finance", exact: true },
          { label: "Tarifas y facturación", href: `${base}/finance/billing`, icon: <Receipt />, module: "finance" },
        ),
      ],
    },
    {
      title: "Configuración",
      items: [
        ...when(can("tenant.catalogs.view"), { label: "Lugares", href: `${base}/locations`, icon: <MapPin /> }, { label: "Tipos de servicio", href: `${base}/services`, icon: <ListChecks /> }),
        ...when(canView, { label: "Actividad", href: `${base}/activity`, icon: <Activity /> }),
        ...when(can("tenant.settings.edit"), { label: "Configuración", href: `${base}/settings`, icon: <Settings /> }),
      ],
    },
    ...getTenantAdminNavGroups(tenantSlug, role),
  ];
  return groups.filter((group) => group.items.length > 0);
}
