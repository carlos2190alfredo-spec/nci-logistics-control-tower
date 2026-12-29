import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import Link from "next/link";
import {
  Brain,
  Building2,
  Link2,
  MessageSquare,
  Route,
  Truck,
  Users,
} from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import { Card, CardHeader, MetricCard, PageHeader, StatusBadge } from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

export const dynamic = "force-dynamic";
export const metadata = { title: "Administración", robots: { index: false } };

export default async function TenantAdminPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.admin.view");

  const db = getDb();
  const [
    memberCount,
    driverCount,
    tripCount,
    feedbackCount,
    pendingInvitations,
    vehicleCount,
    customerCount,
    integrationCount,
    aiSettingEnabled,
    serviceTypeCount,
  ] = await Promise.all([
    db.tenantMembership.count({ where: { tenantId: tenant.id, active: true } }),
    db.driver.count({ where: { tenantId: tenant.id } }),
    db.trip.count({ where: { tenantId: tenant.id } }),
    db.tenantFeedback.count({ where: { tenantId: tenant.id } }),
    db.userInvitation.count({ where: { tenantId: tenant.id, usedAt: null, expiresAt: { gt: new Date() } } }),
    db.vehicle.count({ where: { tenantId: tenant.id } }),
    db.customerAccount.count({ where: { tenantId: tenant.id } }),
    db.tenantIntegration.count({ where: { tenantId: tenant.id } }),
    db.tenantAiSetting.findUnique({ where: { tenantId: tenant.id }, select: { enabled: true } }),
    db.serviceType.count({ where: { tenantId: tenant.id, active: true } }),
  ]);

  const base = `/t/${tenantSlug}/admin`;

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: tenant.name, href: `/t/${tenantSlug}` }, { label: "Administración" }]}
          description="Panel de administración de la empresa."
          title={`Administración — ${tenant.name}`}
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <MetricCard icon={<Users />} label="Miembros" value={memberCount} />
          <MetricCard icon={<Truck />} label="Conductores" value={driverCount} />
          <MetricCard icon={<Route />} label="Viajes totales" value={tripCount} />
          <MetricCard icon={<MessageSquare />} label="Feedback enviado" value={feedbackCount} />
          <MetricCard
            icon={<Building2 />}
            label="Invitaciones pendientes"
            tone={pendingInvitations > 0 ? "warning" : "default"}
            value={pendingInvitations}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader description="Resumen de recursos." icon={<Building2 />} title="Recursos" />
            <dl className="mt-3 grid gap-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-faint-foreground">Vehículos</dt>
                <dd className="font-semibold">{vehicleCount}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-faint-foreground">Clientes</dt>
                <dd className="font-semibold">{customerCount}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-faint-foreground">Tipos de servicio</dt>
                <dd className="font-semibold">{serviceTypeCount}</dd>
              </div>
              {INTEGRATIONS_AVAILABLE ? (
                <div className="flex justify-between">
                  <dt className="text-faint-foreground">Integraciones</dt>
                  <dd className="font-semibold">{integrationCount}</dd>
                </div>
              ) : null}
            </dl>
          </Card>

          <Card>
            <CardHeader description="Accesos rápidos." icon={<Link2 />} title="Acciones" />
            <div className="mt-3 grid gap-2">
              <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href={`${base}/users/new`}>
                Crear usuario
              </Link>
              <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href={`${base}/drivers/new`}>
                Registrar conductor
              </Link>
              {INTEGRATIONS_AVAILABLE ? (
                <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href={`${base}/integrations`}>
                  Configurar integraciones
                </Link>
              ) : null}
              <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href={`${base}/recommendations`}>
                Ver recomendaciones
              </Link>
            </div>
          </Card>

          <Card>
            <CardHeader description="Estado de la empresa." icon={<Brain />} title="Inteligencia" />
            <dl className="mt-3 grid gap-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-faint-foreground">Motor IA</dt>
                <dd>
                  <StatusBadge
                    label={aiSettingEnabled?.enabled ? "Activo" : "Inactivo"}
                    tone={aiSettingEnabled?.enabled ? "success" : "neutral"}
                  />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-faint-foreground">Feedback enviado</dt>
                <dd className="font-semibold">{feedbackCount}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-faint-foreground">Demo</dt>
                <dd>
                  <StatusBadge
                    label={tenant.isDemo ? "Sí" : "No"}
                    tone={tenant.isDemo ? "info" : "neutral"}
                  />
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </TenantShell>
  );
}
