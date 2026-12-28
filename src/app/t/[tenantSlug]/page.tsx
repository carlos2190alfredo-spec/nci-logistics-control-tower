import Link from "next/link";
import {
  Plus,
  Bell,
  Boxes,
  FileCheck2,
  Flame,
  Inbox,
  MapPin,
  Route,
  ShieldCheck,
  TriangleAlert,
  Truck,
} from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { TripMap } from "@/components/trip-map";
import {
  Card,
  CardHeader,
  EmptyState,
  MetricCard,
  PageHeader,
  StatusBadge,
  buttonStyles,
} from "@/components/ui";
import { StartupChecklist } from "@/components/tenant/startup-checklist";
import { buildStartupSteps, hasPendingSteps } from "@/lib/onboarding/startup-steps";
import { getStartupCounts } from "@/lib/server/startup-data";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { ActivityItem } from "@/components/tenant/activity-item";
import { IncidentCard } from "@/components/tenant/incident-card";
import { RequestCard } from "@/components/tenant/request-card";
import { requireTenantPermission } from "@/lib/server/auth";
import { canReviewCustomerMessage } from "@/lib/domain/incident-followup";
import { getTenantOverdueIncidents, getTenantOverview, getTenantPendingMessageCount } from "@/lib/server/tenant-dashboard-data";
import { getComplianceTotals } from "@/lib/server/compliance-data";
import { getMissingDocuments } from "@/lib/server/compliance-rules-data";
import { lightWithMissing } from "@/lib/compliance/rules";
import { getContainerCounts, getContainerDeadlines } from "@/lib/server/container-data";
import { getServicesDue } from "@/lib/server/maintenance-data";
import { getHazmatCounts } from "@/lib/server/hazmat-data";
import { AttentionInbox } from "@/components/tenant/attention-inbox";
import { DispatchPhaseTabs } from "@/components/operations/dispatch-phase-tabs";
import { ATTENTION_LIMITS, buildAttentionItems } from "@/lib/domain/attention";
import { countByDispatchPhase } from "@/lib/domain/dispatch-phase";
import { ETA_EDITABLE_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { getEnabledModules } from "@/lib/server/modules";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import {
  tenantRoleLabel,
  tripStatusLabel,
  tripStatusTone,
} from "@/lib/ui/status";
import { complianceLightLabel, complianceLightTone } from "@/lib/ui/compliance";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Panel" };

export const dynamic = "force-dynamic";

export default async function TenantControlTowerPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  // Vista operativa: el conductor (sin `tenant.view`) es redirigido a su app.
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const {
    requests,
    activeTrips,
    firstTrips,
    vehicles,
    equipment,
    drivers,
    incidents,
    openIncidentCount,
    notifications,
    pendingProofs,
  } = await getTenantOverview({ tenantId: tenant.id, role: membership.role });

  // Señales de los módulos opcionales (ADR-039): solo se consultan los que el tenant tiene encendidos.
  const enabledModules = await getEnabledModules(tenant.id);
  const hasCompliance = enabledModules.includes("compliance") && hasPermission(membership.role, "tenant.compliance.view");
  const hasContainers = enabledModules.includes("containers") && hasPermission(membership.role, "tenant.containers.view");
  const hasHazmat = enabledModules.includes("hazmat") && hasPermission(membership.role, "tenant.hazmat.view");
  // Servicios de flota por vencer: solo si el módulo está encendido y el rol puede abrir /maintenance (la fila enlaza allí).
  const hasServiceAlerts = enabledModules.includes("maintenance") && hasPermission(membership.role, "tenant.maintenance.view");
  const [compliance, containers, hazmat, servicesDue, missingDocuments] = await Promise.all([
    hasCompliance ? getComplianceTotals(tenant.id) : null,
    hasContainers ? getContainerCounts(tenant.id) : null,
    hasHazmat ? getHazmatCounts(tenant.id) : null,
    hasServiceAlerts ? getServicesDue(tenant.id) : null,
    hasCompliance ? getMissingDocuments(tenant.id) : [],
  ]);
  const complianceAtRisk = compliance ? compliance.counts.VENCIDO + compliance.counts.PROXIMO_A_VENCER : 0;
  const complianceLight = compliance ? lightWithMissing(compliance.light, missingDocuments) : "VERDE";
  const missingBlocking = missingDocuments.filter(({ rule }) => rule.blocks).length;

  const messagesToReview = canReviewCustomerMessage(membership.role)
    ? await getTenantPendingMessageCount({ tenantId: tenant.id, role: membership.role })
    : 0;
  const containerDeadlines =
    hasContainers && hasPermission(membership.role, "tenant.containers.view")
      ? await getContainerDeadlines(tenant.id, ATTENTION_LIMITS.containerDueDays)
      : [];
  const overdueIncidents = await getTenantOverdueIncidents({ tenantId: tenant.id, role: membership.role });
  const attentionItems = buildAttentionItems({ trips: activeTrips, requests, incidents, overdueIncidents, servicesDue: servicesDue ?? [], messagesToReview, containers: containerDeadlines });
  const selectedTrip = firstTrips[0];
  const base = `/t/${tenantSlug}`;
  const canCreateTrips = hasPermission(membership.role, "tenant.trips.create");
  const startupSteps = hasPermission(membership.role, "tenant.catalogs.manage")
    ? buildStartupSteps(
        await getStartupCounts(tenant.id),
        {
          canManageCatalogs: true,
          canManageDrivers: hasPermission(membership.role, "tenant.drivers.manage"),
          canCreateTrips,
        },
        base,
      )
    : [];

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          actions={
            canCreateTrips ? (
              <Link className={buttonStyles({ size: "md" })} href={`${base}/trips/new`}>
                <Plus aria-hidden className="size-4" />
                Nuevo viaje
              </Link>
            ) : null
          }
          breadcrumbs={[{ label: tenant.name }, { label: "Resumen" }]}
          description={`Operación en tiempo real: ${activeTrips.length} ${activeTrips.length === 1 ? "servicio" : "servicios"} en curso y ${requests.length} ${requests.length === 1 ? "solicitud" : "solicitudes"} por atender.`}
          meta={<StatusBadge label="Operación en vivo" pulse tone="success" />}
          title={tenant.name}
        />

        {hasPendingSteps(startupSteps) ? <StartupChecklist steps={startupSteps} /> : null}

        {activeTrips.length > 0 || attentionItems.length > 0 ? (
          <div className="grid gap-4">
            {activeTrips.length > 0 ? <DispatchPhaseTabs active={null} basePath={`${base}/trips`} counts={countByDispatchPhase(activeTrips)} /> : null}
            <AttentionInbox base={base} items={attentionItems} />
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <MetricCard
            hint="Por revisar y convertir"
            href={`${base}/requests`}
            icon={<Inbox />}
            label="Solicitudes nuevas"
            tone="primary"
            value={requests.length}
          />
          <MetricCard
            hint="En ejecución ahora"
            href={`${base}/trips`}
            icon={<Route />}
            label="Viajes activos"
            tone="primary"
            value={activeTrips.length}
          />
          <MetricCard
            hint={pendingProofs > 0 ? "Requieren revisión de operaciones" : "Sin pendientes de revisión"}
            href={`${base}/trips`}
            icon={<FileCheck2 />}
            label="Evidencias por aprobar"
            tone={pendingProofs > 0 ? "warning" : "default"}
            value={pendingProofs}
          />
          <MetricCard
            hint={openIncidentCount > 0 ? "Atención requerida" : "Operación sin novedades"}
            href={`${base}/incidents`}
            icon={<TriangleAlert />}
            label="Incidencias abiertas"
            tone={openIncidentCount > 0 ? "danger" : "success"}
            value={openIncidentCount}
          />
          <MetricCard
            hint={`${drivers.length} ${drivers.length === 1 ? "conductor" : "conductores"} · ${equipment.length} ${equipment.length === 1 ? "equipo" : "equipos"}`}
            icon={<Truck />}
            label="Flota disponible"
            value={vehicles.length}
          />
        </div>

        {/* Capa logística Panamá: cumplimiento, contenedores, hazmat */}
        {hasCompliance || hasContainers || hasHazmat ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {compliance ? (
            <>
              <MetricCard
                hint={`Semaforo: ${complianceLightLabel[complianceLight]}`}
                href={`${base}/compliance`}
                icon={<ShieldCheck />}
                label="Documentos por vencer/vencidos"
                tone={complianceLightTone[complianceLight] === "danger" ? "danger" : complianceAtRisk > 0 ? "warning" : "success"}
                value={complianceAtRisk}
              />
              <MetricCard
                hint={compliance.blockingCount > 0 ? "Bloquean despacho" : missingBlocking > 0 ? `Faltan ${missingBlocking} exigidos que bloquean` : "Sin bloqueos"}
                href={`${base}/compliance`}
                icon={<TriangleAlert />}
                label="Documentos que bloquean"
                tone={compliance.blockingCount > 0 || missingBlocking > 0 ? "danger" : "success"}
                value={compliance.blockingCount}
              />
            </>
          ) : null}
          {containers ? (
            <>
              <MetricCard
                hint={containers.accruing > 0 ? "Cargo acumulandose" : `${containers.atRisk} en riesgo`}
                href={`${base}/containers`}
                icon={<Boxes />}
                label="Contenedores en riesgo/cargo"
                tone={containers.accruing > 0 ? "danger" : containers.atRisk > 0 ? "warning" : "default"}
                value={containers.atRisk + containers.accruing}
              />
            </>
          ) : null}
          {hazmat ? (
            <>
              <MetricCard
                hint={hazmat.blocked > 0 ? "No cumplen requisitos" : "Sin bloqueos"}
                href={`${base}/hazmat`}
                icon={<Flame />}
                label="Hazmat no conforme"
                tone={hazmat.blocked > 0 ? "danger" : "success"}
                value={hazmat.blocked}
              />
            </>
          ) : null}
        </div>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="grid min-w-0 grid-cols-1 gap-6">
            <Card>
              <CardHeader
                description={selectedTrip ? `Siguiendo ${selectedTrip.reference}` : "Sin servicios en curso"}
                icon={<MapPin />}
                title={tenant.isDemo ? "Mapa y seguimiento" : "Seguimiento"}
              />
              {selectedTrip ? (
                <div className="anim-scale-in mt-4">
                  {/* El mapa es una simulación (ADR-058): solo se dibuja en empresas demo. */}
                  {tenant.isDemo ? (
                    <TripMap
                      expectedDuration={selectedTrip.expectedDuration}
                      routePoints={selectedTrip.routePoints}
                      simulationPausedAt={selectedTrip.simulationPausedAt}
                      simulationProgress={selectedTrip.simulationProgress}
                      simulationStartedAt={selectedTrip.simulationStartedAt}
                    />
                  ) : (
                    <p className="rounded-lg bg-surface-sunken/70 px-3 py-2.5 text-sm font-medium text-foreground">
                      {selectedTrip.origin} <span aria-hidden>→</span> {selectedTrip.destination}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
                    <span className="font-mono font-semibold text-foreground">{selectedTrip.reference}</span>
                    <StatusBadge label={tripStatusLabel[selectedTrip.status]} tone={tripStatusTone[selectedTrip.status]} />
                    {ETA_EDITABLE_TRIP_STATUSES.includes(selectedTrip.status) ? (
                      <span className="tabular-nums">
                        {selectedTrip.eta ? `ETA ${formatDate(selectedTrip.eta)}` : "ETA por indicar"}
                      </span>
                    ) : null}
                    <Link className="-my-2 ml-auto inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline" href={`${base}/trips`}>
                      Ver todos los viajes →
                    </Link>
                  </div>
                </div>
              ) : (
                <EmptyState
                  className="mt-4"
                  description="Cuando exista un servicio en curso, su avance se mostrará aquí."
                  icon={<MapPin />}
                  title="Sin viajes en seguimiento"
                />
              )}
            </Card>

            <Card>
              <div className="flex items-start justify-between gap-4">
                <CardHeader
                  description={`Últimas ${firstTrips.length} de ${activeTrips.length} en curso`}
                  icon={<Route />}
                  title="Viajes activos"
                />
                <Link className="-my-1 inline-flex min-h-10 shrink-0 items-center text-sm font-medium text-primary hover:underline" href={`${base}/trips`}>
                  Ver todos →
                </Link>
              </div>
              <div className="mt-4 grid gap-3">
                {firstTrips.map((trip) => (
                  <Link
                    className="rounded-lg border border-border p-3.5 transition-colors hover:bg-muted/60"
                    href={`${base}/trips`}
                    key={trip.id}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-mono text-sm font-bold text-foreground">{trip.reference}</p>
                      <StatusBadge label={tripStatusLabel[trip.status]} tone={tripStatusTone[trip.status]} />
                    </div>
                    <p className="mt-1 text-sm font-medium text-foreground">{trip.customerAccount.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {trip.driver?.name ?? "Sin conductor"} · {trip.vehicle?.plate ?? "Sin vehículo"}
                    </p>
                  </Link>
                ))}
                {activeTrips.length === 0 ? (
                  <EmptyState
                    compact
                    description="Confirme una solicitud de cliente para iniciar un nuevo servicio."
                    icon={<Route />}
                    title="No hay viajes activos"
                  />
                ) : null}
              </div>
            </Card>
          </div>

          <div className="grid min-w-0 grid-cols-1 content-start gap-6">
            <Card>
              <div className="flex items-start justify-between gap-4">
                <CardHeader description="Últimas solicitudes por convertir" icon={<Inbox />} title="Solicitudes" />
                <Link className="-my-1 inline-flex min-h-10 shrink-0 items-center text-sm font-medium text-primary hover:underline" href={`${base}/requests`}>
                  Ver todas →
                </Link>
              </div>
              <div className="mt-4 grid gap-3">
                {requests.length ? (
                  requests.slice(0, 3).map((r, i) => (
                    <RequestCard index={i} key={r.id} request={r} tenantSlug={tenantSlug} role={membership.role} />
                  ))
                ) : (
                  <EmptyState compact icon={<Inbox />} title="Sin solicitudes pendientes" />
                )}
              </div>
            </Card>

            <Card>
              <div className="flex items-start justify-between gap-4">
                <CardHeader description="Reportes recientes" icon={<TriangleAlert />} title="Incidencias" />
                <Link className="-my-1 inline-flex min-h-10 shrink-0 items-center text-sm font-medium text-primary hover:underline" href={`${base}/incidents`}>
                  Ver todas →
                </Link>
              </div>
              <div className="mt-4 grid gap-3">
                {incidents.length ? (
                  incidents.slice(0, 3).map((i) => <IncidentCard incident={i} key={i.id} />)
                ) : (
                  <EmptyState compact icon={<TriangleAlert />} title="Sin incidencias" />
                )}
              </div>
            </Card>

            <Card>
              <div className="flex items-start justify-between gap-4">
                <CardHeader description="Notificaciones recientes" icon={<Bell />} title="Actividad" />
                <Link className="-my-1 inline-flex min-h-10 shrink-0 items-center text-sm font-medium text-primary hover:underline" href={`${base}/activity`}>
                  Ver todas →
                </Link>
              </div>
              <div className="mt-4 grid gap-1">
                {notifications.length ? (
                  notifications.slice(0, 5).map((n) => <ActivityItem key={n.id} notification={n} />)
                ) : (
                  <EmptyState compact icon={<Bell />} title="Sin actividad reciente" />
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
