import Link from "next/link";
import { Plus, Route } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { Alert, EmptyState, PageHeader, StatusBadge, buttonStyles } from "@/components/ui";
import { TripOperationsCard } from "@/components/operations/trip-operations-card";
import { TrackingPanel } from "@/components/operations/tracking-panel";
import { DriverPositionPanel } from "@/components/operations/driver-position-panel";
import { requireTenantPermission } from "@/lib/server/auth";
import { hasPermission } from "@/lib/server/tenant-permissions";
import { getEnabledModules } from "@/lib/server/modules";
import { getTripTrackingLinks } from "@/lib/server/tracking-data";
import { getTripPositions } from "@/lib/server/driver-position-data";
import {
  getTenantActiveTrips,
  getTenantDrivers,
  getTenantEquipment,
  getTenantVehicles,
} from "@/lib/server/tenant-dashboard-data";
import { getTripsEligibility } from "@/lib/server/compliance-data";
import { getBlockedAssets } from "@/lib/server/maintenance-data";
import { DispatchBoard } from "@/components/operations/dispatch-board";
import { DispatchPhaseTabs } from "@/components/operations/dispatch-phase-tabs";
import {
  countByDispatchPhase,
  filterByDispatchPhase,
  groupByDispatchPhase,
  isDispatchPhaseKey,
  parseTripsView,
} from "@/lib/domain/dispatch-phase";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";

export const metadata = { title: "Viajes" };

export const dynamic = "force-dynamic";

/** Referencia de viaje valida para mostrar: nunca se refleja texto arbitrario del query string. */
const CREATED_REFERENCE = /^[A-Z0-9-]{3,60}$/;

export default async function TenantTripsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ creado?: string | string[]; fase?: string | string[]; vista?: string | string[] }>;
}) {
  const { tenantSlug } = await params;
  const { creado, fase, vista } = await searchParams;
  const view = parseTripsView(Array.isArray(vista) ? vista[0] : vista);
  const phaseRaw = Array.isArray(fase) ? fase[0] : fase;
  const phase = isDispatchPhaseKey(phaseRaw) ? phaseRaw : null;
  const createdRaw = Array.isArray(creado) ? creado[0] : creado;
  const createdReference = createdRaw && CREATED_REFERENCE.test(createdRaw) ? createdRaw : null;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const viewer = { tenantId: tenant.id, role: membership.role };
  const [trips, vehicles, equipment, drivers, blockedAssets] = await Promise.all([
    getTenantActiveTrips(viewer),
    getTenantVehicles(viewer),
    getTenantEquipment(viewer),
    getTenantDrivers(viewer),
    getBlockedAssets(tenant.id),
  ]);

  // Elegibilidad advisory (no bloquea): una sola consulta para todos los viajes.
  const eligibility = await getTripsEligibility(
    tenant.id,
    trips.map((t) => ({
      id: t.id,
      driver: t.driver ? { code: t.driver.code } : null,
      vehicle: t.vehicle ? { code: t.vehicle.code, plate: t.vehicle.plate } : null,
    })),
  );

  // Seguimiento para el cliente final (ADR-043): módulo opcional apagado por defecto.
  const enabledModules = await getEnabledModules(tenant.id);
  const trackingEnabled = enabledModules.includes("tracking") && hasPermission(membership.role, "tenant.tracking.manage");
  const trackingLinks = trackingEnabled ? await getTripTrackingLinks(tenant.id, trips.map((t) => t.id)) : new Map();

  // Posición del conductor al cambiar de estado (ADR-044): módulo apagado por defecto; solo mando operativo.
  const positionsEnabled = enabledModules.includes("driver_position") && hasPermission(membership.role, "tenant.driverPosition.view");
  const tripPositions = positionsEnabled ? await getTripPositions(tenant.id, trips.map((t) => t.id)) : new Map();

  const phaseCounts = countByDispatchPhase(trips);
  const visibleTrips = filterByDispatchPhase(trips, phase);
  const phaseGroups = groupByDispatchPhase(trips);
  const canCreate = hasPermission(membership.role, "tenant.trips.create");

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
            canCreate ? (
              <Link className={buttonStyles({ size: "md" })} href={`/t/${tenantSlug}/trips/new`}>
                <Plus aria-hidden className="size-4" />
                Nuevo viaje
              </Link>
            ) : null
          }
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Viajes activos" },
          ]}
          description={
            trips.length === 0
              ? "No hay servicios en curso."
              : `${trips.length} servicio(s) en curso, ordenados por fecha programada.`
          }
          meta={<StatusBadge label="Operación en vivo" pulse tone="success" />}
          title="Viajes activos"
        />

        {createdReference ? (
          <Alert tone="success">
            Viaje {createdReference} creado. Asigne ahora la unidad y el conductor en su tarjeta.
          </Alert>
        ) : null}

        {trips.length ? (
          <nav aria-label="Vista de viajes" className="flex items-center gap-1 text-sm">
            {(["lista", "tablero"] as const).map((option) => (
              <Link
                aria-current={view === option ? "page" : undefined}
                className={`inline-flex min-h-10 items-center rounded-lg border px-3.5 font-semibold transition-colors ${
                  view === option ? "border-primary bg-primary/5 text-foreground" : "border-border bg-surface text-muted-foreground hover:bg-muted"
                }`}
                href={option === "tablero" ? `/t/${tenantSlug}/trips?vista=tablero` : `/t/${tenantSlug}/trips`}
                prefetch={false}
                key={option}
              >
                {option === "lista" ? "Lista" : "Tablero"}
              </Link>
            ))}
          </nav>
        ) : null}

        {trips.length && view === "lista" ? <DispatchPhaseTabs active={phase} basePath={`/t/${tenantSlug}/trips`} counts={phaseCounts} /> : null}

        {trips.length && view === "tablero" ? (
          <DispatchBoard basePath={`/t/${tenantSlug}/trips`} groups={phaseGroups} />
        ) : trips.length && visibleTrips.length === 0 ? (
          <EmptyState description="Ningún viaje activo está en esta fase ahora mismo." icon={<Route />} title="Sin viajes en esta fase" />
        ) : trips.length ? (
          <div className="grid gap-4">
            {visibleTrips.map((trip, i) => (
              <div className="grid gap-2" key={trip.id}>
                <TripOperationsCard
                  blockedAssets={blockedAssets}
                  drivers={drivers}
                  eligibilityLight={eligibility.get(trip.id)}
                  equipment={equipment}
                  highlighted={createdReference !== null && trip.reference === createdReference}
                  index={i}
                  role={membership.role}
                  tenantSlug={tenantSlug}
                  trip={trip}
                  vehicles={vehicles}
                />
                {positionsEnabled ? <DriverPositionPanel positions={tripPositions.get(trip.id) ?? []} /> : null}
                {trackingEnabled ? <TrackingPanel links={trackingLinks.get(trip.id) ?? []} tenantSlug={tenantSlug} tripId={trip.id} /> : null}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            action={
              canCreate ? (
                <Link className={buttonStyles({ size: "md" })} href={`/t/${tenantSlug}/trips/new`}>
                  <Plus aria-hidden className="size-4" />
                  Nuevo viaje
                </Link>
              ) : undefined
            }
            description="Registre un pedido con «Nuevo viaje» o confirme una solicitud de un cliente."
            icon={<Route />}
            title="No hay viajes activos"
          />
        )}
      </div>
    </AppShell>
  );
}
