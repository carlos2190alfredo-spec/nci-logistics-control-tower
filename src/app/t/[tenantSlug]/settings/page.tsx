import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import { Gauge, Palette, ToggleRight } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import { Badge, Card, CardHeader, Field, PageHeader, ServerForm, SubmitButton } from "@/components/ui";
import { updateSupportMailAction } from "@/lib/server/settings-actions";
import { isUnconfiguredSupportMail } from "@/lib/server/support-mail-rules";
import { requireTenantPermission } from "@/lib/server/auth";
import { ModulesCard } from "@/components/tenant/modules-card";
import { getDb } from "@/lib/server/db";
import { featureDisplayName, moduleFeatureKey, OPTIONAL_MODULE_KEYS } from "@/lib/modules";
import { isModuleLocked, resolveAvailableModules } from "@/lib/server/modules";
import { cn } from "@/lib/utils";

export const metadata = { title: "Configuración" };

function UsageBar({ label, used, max }: { label: string; used: number; max: number }) {
  const percent = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  const nearLimit = percent >= 80;

  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-foreground">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {used}/{max}
        </span>
      </div>
      <div aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-sunken">
        <div
          className={cn("h-full rounded-full transition-[width] duration-300", nearLimit ? "bg-warning" : "bg-primary")}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function ColorSwatch({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border p-3">
      <span aria-hidden className="size-9 shrink-0 rounded-lg border border-border-strong shadow-xs" style={{ backgroundColor: value ?? "#e2e8f0" }} />
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="font-mono text-xs uppercase text-muted-foreground">{value ?? "Sin definir"}</p>
      </div>
    </div>
  );
}

export default async function TenantSettingsPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  const db = getDb();
  const fullTenant = await db.tenant.findUniqueOrThrow({
    where: { id: tenant.id },
    include: {
      branding: true,
      settings: true,
      plan: true,
      features: true,
      _count: { select: { memberships: true, drivers: true, vehicles: true, customers: true, documents: true } },
    },
  });
  const basePath = `/t/${tenantSlug}`;
  // Los módulos opcionales tienen su propia tarjeta («Módulos»); aquí solo van las funciones del plan.
  const moduleKeys = new Set<string>(OPTIONAL_MODULE_KEYS.map(moduleFeatureKey));
  const planFeatures = fullTenant.features.filter(
    (feature) => !moduleKeys.has(feature.key) && (INTEGRATIONS_AVAILABLE || feature.key !== "integrations"),
  );

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: tenant.name, href: basePath }, { label: "Configuración" }]}
          description="Identidad visual, plan contratado, límites de uso y funciones habilitadas."
          title={`${tenant.name} - Configuración`}
        />

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader
              description="Colores y textos aplicados al portal de sus clientes."
              icon={<Palette />}
              title="Identidad visual"
            />
            <div className="mt-4 grid gap-3">
              <div className="rounded-lg border border-border bg-surface-sunken/60 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-faint-foreground">Wordmark</p>
                <p className="mt-1 text-lg font-bold text-foreground">{fullTenant.branding?.wordmark ?? tenant.name}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <ColorSwatch label="Primario" value={fullTenant.branding?.primary} />
                <ColorSwatch label="Secundario" value={fullTenant.branding?.secondary} />
                <ColorSwatch label="Acento" value={fullTenant.branding?.accent} />
              </div>
              <dl className="grid gap-2 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">Pie de página</dt>
                  <dd className="font-medium text-foreground">{fullTenant.branding?.footerText}</dd>
                </div>
              </dl>
              <ServerForm action={updateSupportMailAction.bind(null, tenantSlug)} className="grid gap-2" resetOnSuccess={false}>
                <Field
                  defaultValue={isUnconfiguredSupportMail(fullTenant.branding?.supportMail) ? "" : fullTenant.branding?.supportMail}
                  help="A este correo llegan los avisos de solicitudes, asignaciones y entregas, y es el contacto que ven sus clientes en el portal."
                  label="Correo de soporte y operaciones"
                  name="supportMail"
                  placeholder="operaciones@suempresa.com"
                  type="email"
                />
                {isUnconfiguredSupportMail(fullTenant.branding?.supportMail) ? (
                  <p className="text-sm text-warning-strong">Aún no está configurado: sin él, los avisos por correo no se envían.</p>
                ) : null}
                <SubmitButton>Guardar correo</SubmitButton>
              </ServerForm>
            </div>
          </Card>

          <div className="grid gap-6">
            <Card>
              <CardHeader
                description={`Plan ${fullTenant.plan.code} y consumo actual de los límites.`}
                icon={<Gauge />}
                title="Plan y límites"
              />
              <div className="mt-4 grid gap-4">
                <UsageBar label="Usuarios" max={fullTenant.plan.maxUsers} used={fullTenant._count.memberships} />
                <UsageBar label="Conductores" max={fullTenant.plan.maxDrivers} used={fullTenant._count.drivers} />
                <UsageBar label="Vehículos" max={fullTenant.plan.maxVehicles} used={fullTenant._count.vehicles} />
                <UsageBar label="Clientes" max={fullTenant.plan.maxCustomers} used={fullTenant._count.customers} />
                <UsageBar label="Documentos" max={fullTenant.plan.maxDocuments} used={fullTenant._count.documents} />
              </div>
            </Card>

            <ModulesCard
              enabled={resolveAvailableModules(fullTenant.features)}
              locked={OPTIONAL_MODULE_KEYS.filter(isModuleLocked)}
              tenantSlug={tenantSlug}
            />

            <Card>
              <CardHeader description="Funciones incluidas en el plan contratado." icon={<ToggleRight />} title="Funciones" />
              <div className="mt-4 flex flex-wrap gap-2">
                {planFeatures.map((feature) => (
                  <Badge key={feature.id} tone={feature.enabled ? "success" : "neutral"}>
                    {featureDisplayName(feature.key)}: {feature.enabled ? "Activa" : "Inactiva"}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </TenantShell>
  );
}
