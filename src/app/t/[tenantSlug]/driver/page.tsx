import Link from "next/link";
import { ArrowLeft, ArrowRight, CalendarClock, CircleAlert, MapPin, Truck, TriangleAlert } from "lucide-react";
import { DriverShell } from "@/components/shell/driver-shell";
import { OfflineProvider } from "@/components/offline/offline-provider";
import { DeliverySection } from "@/components/offline/delivery-section";
import { PendingDeliveriesPanel } from "@/components/offline/pending-deliveries-panel";
import { SyncStatus } from "@/components/offline/sync-status";
import { PendingActionsPanel } from "@/components/offline/pending-actions-panel";
import { OfflineTransitionButton } from "@/components/offline/offline-transition-button";
import { LogoutGuard } from "@/components/offline/logout-guard";
import { DriverViewSnapshot } from "@/components/offline/driver-view-snapshot";
import { driverViewHazmat } from "@/lib/offline/driver-view";
import { OfflineIncidentFormClient } from "@/components/offline/offline-incident-form";
import { LocationConsentCard } from "@/components/offline/location-consent-card";
import { LiveLocationConsentCard } from "@/components/offline/live-location-consent-card";
import { LiveLocationDevice } from "@/components/offline/live-location-device";
import { LiveLocationSharing } from "@/components/offline/live-location-sharing";
import { StopNavigationLinks, TripNavigationLinks } from "@/components/offline/trip-navigation-links";
import { stopPlaces } from "@/lib/domain/navigation-links";
import { RejectedEvidenceNotice } from "@/components/offline/rejected-evidence-notice";
import { DriverCargoInfo } from "@/components/trips/driver-cargo-info";
import { TripSiteInfo } from "@/components/trips/trip-site-info";
import { driverContainers } from "@/lib/domain/driver-cargo";
import { isDepartureTransition } from "@/lib/hazmat/departure";
import { departureProblems } from "@/lib/server/departure-problem";
import { getTripCargo } from "@/lib/server/trip-cargo";
import { tripSiteEntries } from "@/lib/domain/site-info";
import { TRIP_STOP_TYPE_LABEL } from "@/lib/domain/trip-stops";
import { hasActiveConsent } from "@/lib/domain/driver-position";
import { formatPositionAge } from "@/lib/domain/live-location";
import { getDriverLiveState } from "@/lib/server/live-location";
import { getEnabledModules } from "@/lib/server/modules";
import { hasPlanFeature } from "@/lib/server/plan-features";
import { PlanNotIncludedNotice } from "@/components/tenant/plan-not-included";
import {
  Alert,
  Card,
  Collapsible,
  EmptyState,
  StatusBadge,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { nextStatuses } from "@/lib/domain/state-machine";
import { isInRouteReassignEvent } from "@/lib/domain/reassign";
import { isRescheduleEvent } from "@/lib/domain/reschedule";
import { isCorrectionEvent } from "@/lib/domain/trip-correction";
import { tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Mis viajes" };

export default async function DriverPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { tenant, user, membership } = await requireTenantPermission(tenantSlug, "tenant.driverApp.use");
  const db = getDb();
  const driver = await db.driver.findFirst({ where: { tenantId: tenant.id, userId: user.id } });
  // Un DRIVER sin ficha vinculada no ve viajes: con `driverId: undefined` Prisma omitiria el filtro
  // y le mostraria todos los viajes activos del tenant.
  const unlinkedDriver = membership.role === "DRIVER" && !driver;
  if (!(await hasPlanFeature(tenant.id, "driver_app"))) {
    // Sin app del conductor en el plan (AUTZ-06): no se muestran viajes, pero la cola del teléfono sigue montada para
    // que lo que ya estaba pendiente (estados, incidencias, fotos) llegue a la empresa.
    const owner = { userId: user.id, tenantId: tenant.id, tenantSlug, driverId: driver?.id ?? null };
    return (
      <OfflineProvider owner={owner}>
        <DriverShell
          logoutSlot={<LogoutGuard owner={owner} />}
          tenantName={tenant.name}
          title={`${tenant.name} - App Conductor`}
          user={{ name: user.name }}
        >
          <div className="anim-page grid gap-4">
            <SyncStatus />
            <PendingActionsPanel />
            <PendingDeliveriesPanel />
            <PlanNotIncludedNotice title="App del conductor" />
          </div>
        </DriverShell>
      </OfflineProvider>
    );
  }
  // Antes de leer los viajes: lo que el servidor confirme después de este momento no está en esta pantalla.
  const renderedAt = new Date().toISOString();
  const trips = unlinkedDriver ? [] : await db.trip.findMany({
    where: {
      tenantId: tenant.id,
      ...(membership.role === "DRIVER" && driver ? { driverId: driver.id } : {}),
      status: { notIn: ["CLOSED", "CANCELLED"] },
    },
    include: {
      vehicle: true,
      equipment: true,
      serviceType: { select: { requiresEquipment: true } },
      customerAccount: true,
      proof: true,
      // Contacto e instrucciones del sitio (ADR-082). El `where` de arriba ya limita al conductor y a la empresa.
      serviceRequest: { select: { cargoDetails: true, customerNotes: true } },
      stops: {
        where: { tenantId: tenant.id },
        orderBy: { sequence: "asc" },
        select: { type: true, label: true, addressText: true, contactName: true, contactPhone: true, instructions: true, latitude: true, longitude: true },
      },
      fileAttachments: { where: { rejectedAt: { not: null } }, select: { id: true } },
      events: { orderBy: { createdAt: "desc" }, take: 5 },
    },
    orderBy: { scheduledAt: "asc" },
  });

  const enabledModules = await getEnabledModules(tenant.id);

  // Contenedor y carga peligrosa de cada viaje; los viajes ya vienen limitados a la empresa y al conductor.
  const tripCargo = await getTripCargo(tenant.id, trips.map((trip) => trip.id), { containers: enabledModules.includes("containers") });
  // Por qué no puede salir cada viaje al que le toca salir (ADR-087).
  const departureBlocked = await departureProblems(
    tenant.id,
    trips.filter((trip) => nextStatuses(trip.status, membership.role).some((next) => isDepartureTransition(trip.status, next))).map((trip) => trip.id),
  );

  // Enlaces a Google Maps / Waze (ADR-057): los lugares del catálogo de ESTE tenant solo afinan el destino.
  const navigationOn = enabledModules.includes("navigation_links");
  const navigationPlaces =
    navigationOn && trips.length
      ? await db.location.findMany({
          where: {
            tenantId: tenant.id,
            active: true,
            name: { in: trips.flatMap((trip) => [trip.origin.trim(), trip.destination.trim()]), mode: "insensitive" },
          },
          select: { name: true, address: true, latitude: true, longitude: true },
        })
      : [];

  // Posición al cambiar de estado (ADR-044): módulo apagado por defecto y consentimiento propio del conductor.
  const positionModuleOn = membership.role === "DRIVER" && enabledModules.includes("driver_position");
  const positionConsent = positionModuleOn
    ? await db.driverLocationConsent.findUnique({
        where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
        select: { textVersion: true, revokedAt: true },
      })
    : null;
  const consentAccepted = hasActiveConsent(positionConsent);

  // Ubicación en vivo (ADR-073): módulo apagado y bloqueado por defecto. La tarjeta sigue visible con el módulo
  // apagado si queda un consentimiento que el conductor pueda retirar.
  const liveOn = enabledModules.includes("live_position");
  const live = membership.role === "DRIVER" ? await getDriverLiveState(tenant.id, user.id) : null;
  const deviceStatus = live?.device
    ? live.device.lastSeenAt
      ? `Código activo. Último envío recibido ${formatPositionAge(live.device.lastSeenAt)}.`
      : "Código activo. Aún no se ha recibido nada de ese teléfono."
    : null;

  // Copia mínima para verlos sin señal (ADR-071): solo para el propio conductor, nunca la vista de oficina.
  const offlineView =
    membership.role === "DRIVER" && driver
      ? {
          userId: user.id,
          tenantId: tenant.id,
          tenantSlug,
          trips: trips.map((trip) => ({
            reference: trip.reference,
            status: tripStatusLabel[trip.status],
            origin: trip.origin,
            destination: trip.destination,
            scheduled: formatDate(trip.scheduledAt),
            unit: [trip.vehicle?.code ?? "Unidad pendiente", trip.equipment?.code].filter(Boolean).join(" · "),
            containers: driverContainers(tripCargo.get(trip.id)?.containers ?? [], trip.serviceRequest?.cargoDetails),
            hazmat: driverViewHazmat(tripCargo.get(trip.id)?.hazmat ?? []),
            blocked: departureBlocked.has(trip.id),
          })),
        }
      : null;

  const owner = { userId: user.id, tenantId: tenant.id, tenantSlug, driverId: driver?.id ?? null };
  const ownerKey = `${user.id}::${tenant.id}::${driver?.id ?? "no-driver"}`;

  return (
    <OfflineProvider owner={owner}>
      <DriverShell
        logoutSlot={<LogoutGuard owner={owner} />}
        tenantName={tenant.name}
        title={`${tenant.name} - App Conductor`}
        topNav={
          membership.role !== "DRIVER" ? (
            <Link
              className="inline-flex items-center gap-1.5 rounded-lg border border-nav-border px-3 py-1.5 text-xs font-semibold text-nav-muted transition-colors hover:bg-nav-surface hover:text-nav-foreground"
              href={`/t/${tenantSlug}`}
            >
              <ArrowLeft aria-hidden className="size-3.5" />
              Centro de control
            </Link>
          ) : undefined
        }
        user={{ name: user.name }}
      >
        <div className="anim-page grid gap-4">
          <DriverViewSnapshot view={offlineView} />
          <SyncStatus />
          <PendingActionsPanel />
          <PendingDeliveriesPanel />
          <RejectedEvidenceNotice
            trips={trips.flatMap((trip) =>
              trip.proof?.status === "REJECTED" ? [{ id: trip.id, reference: trip.reference, reason: trip.proof.rejectionReason }] : [],
            )}
          />
          {live && liveOn && live.consentAccepted ? (
            <>
              <LiveLocationSharing hasActiveTrip={live.hasActiveTrip} paused={live.paused} tenantSlug={tenantSlug} />
              <LiveLocationDevice status={deviceStatus} tenantSlug={tenantSlug} />
            </>
          ) : null}
          {live && (liveOn || live.consentOnFile) ? (
            <LiveLocationConsentCard
              accepted={liveOn && live.consentAccepted}
              available={liveOn}
              tenantSlug={tenantSlug}
              withdrawable={live.consentOnFile}
            />
          ) : null}
          {positionModuleOn ? <LocationConsentCard accepted={consentAccepted} tenantSlug={tenantSlug} /> : null}
          {trips.length ? (
            trips.map((trip, index) => {
              const next = nextStatuses(trip.status, membership.role);
              const proofRejected = trip.proof?.status === "REJECTED";
              const proofWaiting = trip.proof?.status === "SUBMITTED" && trip.status === "EVIDENCE_SUBMITTED";

              return (
                <Card
                  className="anim-item scroll-mt-20 p-4 sm:p-5"
                  data-testid={`driver-trip-card-${trip.id}`}
                  id={`viaje-${trip.id}`}
                  key={trip.id}
                  style={{ "--stagger": index } as React.CSSProperties}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-mono text-lg font-bold tracking-tight text-foreground">{trip.reference}</h2>
                    <StatusBadge label={tripStatusLabel[trip.status]} tone={tripStatusTone[trip.status]} />
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{trip.customerAccount.name}</p>

                  <div className="mt-3 grid gap-2 rounded-xl bg-surface-sunken/80 p-3.5">
                    <p className="flex items-start gap-2 text-base font-semibold leading-6 text-foreground">
                      <MapPin aria-hidden className="mt-0.5 size-4.5 shrink-0 text-primary" />
                      {trip.origin}
                    </p>
                    <p className="flex items-start gap-2 text-base font-semibold leading-6 text-foreground">
                      <ArrowRight aria-hidden className="mt-0.5 size-4.5 shrink-0 text-faint-foreground" />
                      {trip.destination}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <CalendarClock aria-hidden className="size-4" />
                        {formatDate(trip.scheduledAt)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Truck aria-hidden className="size-4" />
                        {trip.vehicle?.code ?? "Unidad pendiente"} · {trip.equipment?.code ?? (trip.serviceType.requiresEquipment ? "Equipo pendiente" : "Sin equipo")}
                      </span>
                    </div>
                  </div>

                  {trip.stops.length ? (
                    <section aria-label="Paradas del viaje" className="mt-3 rounded-xl border border-border bg-surface p-3.5" data-testid={`driver-stops-${trip.id}`}>
                      <p className="text-sm font-bold text-foreground">Paradas</p>
                      <ol className="mt-2 grid list-decimal gap-1.5 pl-5 text-sm">
                        {trip.stops.map((stop, index) => (
                          <li key={index}>
                            <span className="font-semibold text-foreground">{TRIP_STOP_TYPE_LABEL[stop.type]}</span>
                            <span className="break-words text-muted-foreground"> · {stop.label ? `${stop.label}, ` : ""}{stop.addressText}</span>
                            {navigationOn ? <StopNavigationLinks stop={stop} /> : null}
                          </li>
                        ))}
                      </ol>
                    </section>
                  ) : null}

                  <DriverCargoInfo
                    containers={driverContainers(tripCargo.get(trip.id)?.containers ?? [], trip.serviceRequest?.cargoDetails)}
                    hazmat={tripCargo.get(trip.id)?.hazmat ?? []}
                    testId={`driver-cargo-${trip.id}`}
                  />

                  {departureBlocked.has(trip.id) ? (
                    <Alert className="mt-3" title="Salida frenada" tone="danger">
                      {departureBlocked.get(trip.id)}
                    </Alert>
                  ) : null}

                  <TripSiteInfo entries={tripSiteEntries(trip.serviceRequest, trip.stops)} testId={`driver-site-info-${trip.id}`} />

                  {navigationOn ? (
                    /* Una parada con coordenadas y la misma dirección que la recogida o la entrega afina ese enlace. */
                    <TripNavigationLinks destination={trip.destination} origin={trip.origin} places={[...stopPlaces(trip.stops), ...navigationPlaces]} />
                  ) : null}

                  {next.length ? (
                    <div className="mt-4">
                      <OfflineTransitionButton
                        capturePosition={consentAccepted}
                        currentStatus={trip.status}
                        renderedAt={renderedAt}
                        role={membership.role}
                        tripId={trip.id}
                        tripReference={trip.reference}
                      />
                    </div>
                  ) : null}

                  {proofWaiting ? (
                    <Alert className="mt-4" tone="success" title="Evidencia enviada">
                      Operaciones está revisando su evidencia. No se requiere acción adicional.
                    </Alert>
                  ) : null}

                  <Collapsible className="mt-4" defaultOpen icon={<TriangleAlert />} summary="Reportar incidencia" tone="warning">
                    <OfflineIncidentFormClient requiresReview={membership.role === "DRIVER"} tripId={trip.id} tripReference={trip.reference} />
                  </Collapsible>

                  {/* Enviada y en revisión: el formulario se oculta. Si operaciones la rechaza, vuelve. */}
                  <DeliverySection
                    ownerKey={ownerKey}
                    proofRejected={proofRejected ?? false}
                    proofWaiting={proofWaiting}
                    rejectedFileIds={trip.fileAttachments.map((file) => file.id)}
                    rejectionReason={trip.proof?.rejectionReason}
                    renderedAt={renderedAt}
                    role={membership.role}
                    serverStatus={trip.status}
                    tripId={trip.id}
                    tripReference={trip.reference}
                  />

                  {trip.events.length ? (
                    <details className="group mt-4">
                      <summary className="flex min-h-10 cursor-pointer items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-faint-foreground transition-colors hover:text-muted-foreground">
                        <CircleAlert aria-hidden className="size-3.5" />
                        Últimas acciones registradas
                      </summary>
                      <ul className="mt-2 grid gap-1 text-xs text-muted-foreground">
                        {trip.events.map((event) => (
                          <li className="tabular-nums" key={event.id}>
                            {formatDate(event.createdAt)} — {isRescheduleEvent(event) || isCorrectionEvent(event) ? event.note : isInRouteReassignEvent(event) ? "Cambio de unidad o conductor" : tripStatusLabel[event.toStatus]}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </Card>
              );
            })
          ) : (
            <EmptyState
              description="Cuando operaciones le asigne un viaje, aparecerá aquí con la siguiente acción a realizar."
              icon={<Truck />}
              title="Sin viajes asignados"
            />
          )}
        </div>
      </DriverShell>
    </OfflineProvider>
  );
}
