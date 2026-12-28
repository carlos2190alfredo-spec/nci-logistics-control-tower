import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import { Settings } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  Collapsible,
  DataTable,
  Field,
  PageHeader,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";
import { PLAN_FEATURE_LABEL, PLAN_FEATURES, planIncludes } from "@/lib/server/plan-features";
import { updatePlanLimitsAction } from "@/lib/server/plan-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Planes", robots: { index: false } };

const LIMIT_FIELDS = [
  { name: "maxUsers", label: "Usuarios" },
  { name: "maxDrivers", label: "Conductores" },
  { name: "maxVehicles", label: "Vehículos" },
  { name: "maxCustomers", label: "Clientes" },
  { name: "maxDocuments", label: "Documentos (frena fotos de oficina)" },
] as const;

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
                  <TableHeaderCell className="text-right">Máx. usuarios</TableHeaderCell>
                  <TableHeaderCell className="text-right">Máx. conductores</TableHeaderCell>
                  <TableHeaderCell className="text-right">Máx. vehículos</TableHeaderCell>
                  <TableHeaderCell className="text-right">Máx. clientes</TableHeaderCell>
                  <TableHeaderCell className="text-right">Máx. documentos</TableHeaderCell>
                  <TableHeaderCell>No incluye</TableHeaderCell>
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
                    <TableCell>{PLAN_FEATURES.filter((feature) => !planIncludes(p, feature)).map((feature) => PLAN_FEATURE_LABEL[feature]).join(", ") || "Nada"}</TableCell>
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

        <Card>
          <CardHeader
            description="El cambio vale para todas las empresas del plan. Bajar un límite no borra ni desactiva nada: quien ya lo supera no puede agregar más. El de documentos solo frena las fotos que sube la oficina."
            icon={<Settings />}
            title="Editar límites"
          />
          <div className="mt-4 grid gap-3">
            {plans.map((plan) => (
              <Collapsible key={plan.id} summary={`Límites de ${plan.name}`} tone="default">
                <ServerForm
                  action={updatePlanLimitsAction}
                  className="grid gap-3 sm:grid-cols-5"
                  resetOnSuccess={false}
                  testId={`plan-limits-${plan.code}`}
                >
                  <input name="planId" type="hidden" value={plan.id} />
                  {LIMIT_FIELDS.map((field) => (
                    <Field
                      defaultValue={String(plan[field.name])}
                      key={`${field.name}:${plan[field.name]}`}
                      label={field.label}
                      max="1000000"
                      min="1"
                      name={field.name}
                      type="number"
                    />
                  ))}
                  <div className="sm:col-span-5">
                    <SubmitButton>Guardar límites</SubmitButton>
                  </div>
                </ServerForm>
              </Collapsible>
            ))}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
