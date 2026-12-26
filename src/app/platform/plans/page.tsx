import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import { Settings } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  DataTable,
  PageHeader,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Planes", robots: { index: false } };

export default async function PlatformPlansPage() {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const db = getDb();
  const plans = await db.tenantPlan.findMany({
    include: { _count: { select: { tenants: true } } },
    orderBy: { code: "asc" },
  });

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: "Plataforma", href: "/platform" }, { label: "Planes" }]}
          description="Configuración de planes y límites por nivel."
          title="Gestión de Planes"
        />

        <Card>
          <CardHeader description="Planes disponibles y sus límites." icon={<Settings />} title="Planes" />
          <div className="mt-4">
            <DataTable caption="Planes de la plataforma">
              <TableHead>
                <tr>
                  <TableHeaderCell>Plan</TableHeaderCell>
                  <TableHeaderCell>Código</TableHeaderCell>
                  <TableHeaderCell className="text-right">Max usuarios</TableHeaderCell>
                  <TableHeaderCell className="text-right">Max conductores</TableHeaderCell>
                  <TableHeaderCell className="text-right">Max vehículos</TableHeaderCell>
                  <TableHeaderCell className="text-right">Max clientes</TableHeaderCell>
                  <TableHeaderCell className="text-right">Max documentos</TableHeaderCell>
                  <TableHeaderCell>Portal</TableHeaderCell>
                  <TableHeaderCell>Driver app</TableHeaderCell>
                  {INTEGRATIONS_AVAILABLE ? <TableHeaderCell>Integraciones</TableHeaderCell> : null}
                  <TableHeaderCell className="text-right">Empresas</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {plans.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-semibold">{p.name}</TableCell>
                    <TableCell><code className="text-xs">{p.code}</code></TableCell>
                    <TableCell className="text-right" numeric>{p.maxUsers}</TableCell>
                    <TableCell className="text-right" numeric>{p.maxDrivers}</TableCell>
                    <TableCell className="text-right" numeric>{p.maxVehicles}</TableCell>
                    <TableCell className="text-right" numeric>{p.maxCustomers}</TableCell>
                    <TableCell className="text-right" numeric>{p.maxDocuments}</TableCell>
                    <TableCell>
                      <StatusBadge label={p.portalEnabled ? "Sí" : "No"} tone={p.portalEnabled ? "success" : "neutral"} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge label={p.driverAppEnabled ? "Sí" : "No"} tone={p.driverAppEnabled ? "success" : "neutral"} />
                    </TableCell>
                    {INTEGRATIONS_AVAILABLE ? (
                      <TableCell>
                        <StatusBadge label={p.integrationsEnabled ? "Sí" : "No"} tone={p.integrationsEnabled ? "success" : "neutral"} />
                      </TableCell>
                    ) : null}
                    <TableCell className="text-right" numeric>{p._count.tenants}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
