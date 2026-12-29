import Link from "next/link";
import { Plus, Route } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { Alert, EmptyState, PageHeader, Pagination, StatusBadge, buttonStyles } from "@/components/ui";
import { TripOperationsCard } from "@/components/operations/trip-operations-card";
import { getRouteMode } from "@/lib/routes/route-service";
import { TrackingPanel } from "@/components/operations/tracking-panel";
import { DriverPositionPanel } from "@/components/operations/driver-position-panel";
import { requireTenantPermission } from "@/lib/server/auth";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { getEnabledModules } from "@/lib/server/modules";
import { getTripTrackingLinks } from "@/lib/server/tracking-data";
import { getTripPositions } from "@/lib/server/driver-position-data";
import {
  getTenantActiveTripsPage,
  getTenantDispatchBoard,
  getTenantDrivers,
  getTenantEquipment,
  getTenantVehicles,
} from "@/lib/server/tenant-dashboard-data";
import { getTripsBlockers, getTripsEligibility } from "@/lib/server/compliance-data";
import { getTripCargo } from "@/lib/server/trip-cargo";
import { getDb } from "@/lib/server/db";
import { getBlockedAssets } from "@/lib/server/maintenance-data";
import { DispatchBoard } from "@/components/operations/dispatch-board";
import { DispatchPhaseTabs } from "@/components/operations/dispatch-phase-tabs";
import { SearchForm } from "@/components/tenant/search-form";
import { parsePagination } from "@/lib/pagination/parse";
import { isDispatchPhaseKey, parseTripsView } from "@/lib/domain/dispatch-phase";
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
  searchParams: Promise<{ creado?: string | string[]; fase?: string | string[]; vista?: string | string[]; page?: string | string[]; viaje?: string | string[]; q?: string | string[] }>;
}) {
  const { tenantSlug } = await params;
  const { creado, fase, vista, page, viaje, q } = await searchParams;
  const search = parsePagination({ q }).search;
  const view = parseTripsView(Array.isArray(vista) ? vista[0] : vista);
  const phaseRaw = Array.isArray(fase) ? fase[0] : fase;
  const phase = isDispatchPhaseKey(phaseRaw) ? phaseRaw : null;
  const createdRaw = Array.isArray(creado) ? creado[0] : creado;
  const createdReference = createdRaw && CREATED_REFERENCE.test(createdRaw) ? createdRaw : null;
  const requestedPage = typeof page === "string" && /^[1-9][0-9]{0,5}$/.test(page) ? Number(page) : null;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const viewer = { tenantId: tenant.id, role: membership.role };
  const enabledModules = await getEnabledModules(tenant.id);
  // Seguimiento para el cliente final (ADR-043): módulo opcional apagado por defecto.
  const trackingEnabled = enabledModules.includes("tracking") && hasPermission(membership.role, "tenant.tracking.manage");
  // Posición del conductor al cambiar de estado (ADR-044): módulo apagado por defecto; solo mando operativo.
  const positionsEnabled = enabledModules.includes("driver_position") && hasPermission(membership.role, "tenant.driverPosition.view");

  // El tablero no tiene acciones: solo carga sus columnas. La lista carga una página de tarjetas (ADR-069).
  const board = view === "tablero" ? await getTenantDispatchBoard(viewer, search) : null;
  const list =
    view === "lista"
      ? await getTenantActiveTripsPage(viewer, {
          page: requestedPage,
          phase,
          tripId: typeof viaje === "string" ? viaje : null,
          reference: createdReference,
          search,
        })
      : null;
  const totalActive = board?.totalActive ?? list?.totalActive ?? 0;
  const trips = list?.trips ?? [];
  const [vehicles, equipment, drivers, blockedAssets] = trips.length
    ? await Promise.all([getTenantVehicles(viewer), getTenantEquipment(viewer), getTenantDrivers(viewer), getBlockedAssets(tenant.id)])
    : [[], [], [], new Set<string>()];

  // Elegibilidad advisory (no bloquea): una sola consulta para los viajes de la página.
  const eligibility = await getTripsEligibility(
    tenant.id,
    trips.map((t) => ({
      id: t.id,
      driver: t.driver ? { code: t.driver.code } : null,
      vehicle: t.vehicle ? { code: t.vehicle.code, plate: t.vehicle.plate } : null,
    })),
  );
  const blockers = await getTripsBlockers(tenant.id, trips);
  const linkedCargo = await getTripCargo(tenant.id, trips.map((t) => t.id), { containers: enabledModules.includes("containers") });
  const trackingLinks = trackingEnabled ? await getTripTrackingLinks(tenant.id, trips.map((t) => t.id)) : new Map();
  const tripPositions = positionsEnabled ? await getTripPositions(tenant.id, trips.map((t) => t.id)) : new Map();

  const canCreate = hasPermission(membership.role, "tenant.trips.create");
  // Listas para «Corregir datos del viaje»: solo para quien puede usarlo.
  const catalogQuery = { where: { tenantId: tenant.id }, select: { id: true, name: true, active: true }, orderBy: { name: "asc" as const } };
  const [customers, serviceTypes] =
    canCreate && trips.length
      ? await Promise.all([getDb().customerAccount.findMany(catalogQuery), getDb().serviceType.findMany(catalogQuery)])
      : [undefined, undefined];
  const searchQuery = search ? `q=${encodeURIComponent(search)}&` : "";
  const pageUrl = (target: number) => `/t/${tenantSlug}/trips?${phase ? `fase=${phase}&` : ""}${searchQuery}page=${target}`;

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
            search
              ? `${totalActive} servicio(s) en curso coinciden con la búsqueda.`
              : totalActive === 0
                ? "No hay servicios en curso."
                : `${totalActive} servicio(s) en curso, ordenados por fecha programada.`
          }
          meta={<StatusBadge label="Operación en vivo" pulse tone="success" />}
          title="Viajes activos"
        />

        {createdReference ? (
          <Alert tone="success">
            Viaje {createdReference} creado. Asigne ahora la unidad y el conductor en su tarjeta.
          </Alert>
        ) : null}

        {totalActive || search ? (
          <SearchForm
            action={`/t/${tenantSlug}/trips`}
            keep={{ vista: view === "tablero" ? "tablero" : null, fase: phase }}
            label="Buscar viajes"
            placeholder="Referencia, cliente, conductor, unidad o ruta"
            query={search}
          />
        ) : null}

        {totalActive ? (
          <nav aria-label="Vista de viajes" className="flex items-center gap-1 text-sm">
            {(["lista", "tablero"] as const).map((option) => (
              <Link
                aria-current={view === option ? "page" : undefined}
                className={`inline-flex min-h-10 items-center rounded-lg border px-3.5 font-semibold transition-colors ${
                  view === option ? "border-primary bg-primary/5 text-foreground" : "border-border bg-surface text-muted-foreground hover:bg-muted"
                }`}
                href={
                  option === "tablero"
                    ? `/t/${tenantSlug}/trips?vista=tablero${search ? `&q=${encodeURIComponent(search)}` : ""}`
                    : `/t/${tenantSlug}/trips${search ? `?q=${encodeURIComponent(search)}` : ""}`
                }
                prefetch={false}
                key={option}
              >
                {option === "lista" ? "Lista" : "Tablero"}
              </Link>
            ))}
          </nav>
        ) : null}

        {totalActive && list ? <DispatchPhaseTabs active={phase} basePath={`/t/${tenantSlug}/trips`} counts={list.phaseCounts} search={search} /> : null}

        {totalActive && board ? (
          <DispatchBoard basePath={`/t/${tenantSlug}/trips`} columns={board.columns} search={search} />
        ) : totalActive && trips.length === 0 ? (
          <EmptyState description="Ningún viaje activo está en esta fase ahora mismo." icon={<Route />} title="Sin viajes en esta fase" />
        ) : totalActive ? (
          <div className="grid gap-4">
            {trips.map((trip, i) => (
              <div className="grid gap-2" key={trip.id}>
                <TripOperationsCard
                  blockedAssets={blockedAssets}
                  blockers={blockers.get(trip.id)}
                  linkedCargo={linkedCargo.get(trip.id)}
                  hazmatModuleEnabled={enabledModules.includes("hazmat")}
                  canCalculateRoute={tenant.isDemo || getRouteMode() === "google"}
                  isDemo={tenant.isDemo}
                  complianceEnabled={enabledModules.includes("compliance")}
                  customers={customers}
                  drivers={drivers}
                  eligibilityLight={eligibility.get(trip.id)}
                  equipment={equipment}
                  highlighted={createdReference !== null && trip.reference === createdReference}
                  index={i}
                  role={membership.role}
                  serviceTypes={serviceTypes}
                  tenantSlug={tenantSlug}
                  trip={trip}
                  vehicles={vehicles}
                />
                {positionsEnabled ? <DriverPositionPanel positions={tripPositions.get(trip.id) ?? []} /> : null}
                {trackingEnabled ? <TrackingPanel links={trackingLinks.get(trip.id) ?? []} tenantSlug={tenantSlug} tripId={trip.id} /> : null}
              </div>
            ))}
            {list ? (
              <Pagination
                buildUrl={pageUrl}
                hasNext={list.page < list.pageCount}
                hasPrev={list.page > 1}
                page={list.page}
                pageSize={list.pageSize}
                prefetch={false}
                total={list.total}
                totalPages={list.pageCount}
              />
            ) : null}
          </div>
        ) : search ? (
          <EmptyState description="Revise lo escrito o quite la búsqueda para ver todos los viajes activos." icon={<Route />} title="Ningún viaje activo coincide" />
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
            description={
              canCreate
                ? "Registre un pedido con «Nuevo viaje» o confirme una solicitud de un cliente."
                : "Cuando operaciones registre un pedido o confirme una solicitud, aparecerá aquí."
            }
            icon={<Route />}
            title="No hay viajes activos"
          />
        )}
      </div>
    </AppShell>
  );
}
