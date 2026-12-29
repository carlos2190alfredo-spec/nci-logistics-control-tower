import Link from "next/link";
import { normalizeFleetCode } from "@/lib/fleet/asset-code";
import { assetLabel } from "@/lib/fleet/asset-label";
import { summarizeCargo } from "@/lib/domain/cargo-summary";
import { ArrowRight, Ban, Brain, CalendarClock, CircleAlert, ClipboardCheck, FileCheck2, MapPin, Pencil, Route, TriangleAlert, Truck, User } from "lucide-react";
import type { Prisma, TenantRole, TripStatus } from "@/generated/prisma";
import { dispatchPhaseOf, tripStateLayers } from "@/lib/domain/dispatch-phase";
import { IN_ROUTE_REASSIGNABLE_STATUSES, isInRouteReassignEvent, wasUploadedAfterChange } from "@/lib/domain/reassign";
import { ASSIGNABLE_TRIP_STATUSES, ETA_EDITABLE_TRIP_STATUSES, exceptionStatuses, nextStatuses } from "@/lib/domain/state-machine";
import { TripExceptionFields } from "@/components/operations/trip-exception-fields";
import { TripStopsForm } from "@/components/operations/trip-stops-form";
import { formatCoordinates } from "@/lib/domain/map-location";
import { TRIP_STOP_TYPE_LABEL } from "@/lib/domain/trip-stops";
import { isOperationsPhotoKey, proofApprovalBlock } from "@/lib/domain/proof-evidence";
import { TripPhotoForm } from "@/components/operations/trip-photo-form";
import { toTenantLocalInput } from "@/lib/datetime";
import { isRescheduleEvent, RESCHEDULABLE_TRIP_STATUSES } from "@/lib/domain/reschedule";
import { CORRECTABLE_TRIP_STATUSES, isCorrectionEvent } from "@/lib/domain/trip-correction";
import { FIELD_LIMITS } from "@/lib/catalog/limits";
import { durationHoursValue, TRIP_DURATION_HELP, TRIP_DURATION_HOURS } from "@/lib/domain/trip-duration";
import { correctTripAction } from "@/lib/server/trip-correction-actions";
import { reassignInRouteAction } from "@/lib/server/reassign-actions";
import { rescheduleTripAction } from "@/lib/server/reschedule-actions";
import { setTripEtaAction } from "@/lib/server/trip-eta-actions";
import {
  approveProofAction,
  assignTripAction,
  rejectProofAction,
  reportIncidentAction,
  transitionTripAction,
} from "@/lib/server/actions";
import { calculateRouteEstimateAction } from "@/lib/server/route-actions";
import { dismissDriverRecommendationAction, generateDriverRecommendationAction } from "@/lib/server/driver-recommendation-actions";
import { latestSuggestion, pendingSuggestion } from "@/lib/domain/driver-suggestion";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { fileStatusLabel, fileStatusTone, proofStatusLabel, proofStatusTone, tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { formatDate, formatDateShort } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/button";
import { buttonStyles } from "@/components/ui/button-styles";
import { ActionForm } from "@/components/ui/action-form";
import { Collapsible } from "@/components/ui/collapsible";
import { Field, SelectField, TextArea } from "@/components/ui/field";
import { Timeline, TimelineItem } from "@/components/ui/timeline";
import { OperationsIncidentForm } from "@/components/tenant/operations-incident-form";
import { canReportIncidents } from "@/lib/domain/incident-followup";
import {
  complianceLightLabel,
  complianceLightTone,
  tripComplianceLight,
  type ComplianceLight,
} from "@/lib/ui/compliance";
import { TripDocumentBlockers } from "@/components/operations/trip-document-blockers";
import { TripLinkedCargo } from "@/components/operations/trip-linked-cargo";
import type { TripBlocker } from "@/lib/server/compliance-data";
import type { TripCargo } from "@/lib/server/trip-cargo";

export type OperationsTrip = Prisma.TripGetPayload<{
  include: {
    customerAccount: true;
    driver: true;
    vehicle: true;
    equipment: true;
    serviceType: { select: { name: true; code: true; requiresEquipment: true } };
    serviceRequest: { select: { cargoDetails: true; priority: true; source: true; internalNotes: true; customerNotes: true } };
    proof: true;
    documents: true;
    fileAttachments: { select: { id: true; filename: true; status: true; proofId: true; objectKey: true; mimeType: true; rejectedAt: true } };
    events: true;
    assignments: { select: { createdAt: true; active: true; notes: true; driver: { select: { userId: true } } } };
    stops: true;
    routeEstimates: true;
    driverRecommendations: true;
  };
}>;

type Resource = { id: string; code: string };
type Vehicle = Resource & { type: string; plate: string };
type Equipment = Resource & { type: string };
type Driver = Resource & { name: string; status?: string };
type CatalogOption = { id: string; name: string; active: boolean };

/** Verbo de la accion de excepcion, en vez del nombre del estado destino. */
const exceptionActionLabel: Partial<Record<TripStatus, string>> = {
  CANCELLED: "Cancelar servicio",
  DELIVERY_FAILED: "Registrar entrega fallida",
  IN_TRANSIT: "Reintentar entrega o retornar carga",
};

/**
 * Tarjeta operativa de viaje para el centro de control.
 * Solo muestra las acciones validas para el estado actual y el rol.
 */
export function TripOperationsCard({
  trip,
  tenantSlug,
  role,
  vehicles,
  equipment,
  drivers,
  index = 0,
  eligibilityLight,
  complianceEnabled = false,
  blockedAssets,
  highlighted = false,
  customers,
  serviceTypes,
  isDemo = false,
  canCalculateRoute = false,
  blockers = [],
  linkedCargo,
  hazmatModuleEnabled = false,
}: {
  trip: OperationsTrip;
  tenantSlug: string;
  role: TenantRole;
  vehicles: Vehicle[];
  equipment: Equipment[];
  drivers: Driver[];
  /**
   * Set de activos bloqueados por mantenimiento con formato
   * `VEHICULO:CODIGO` o `EQUIPO:CODIGO`. Sus opciones se marcan como
   * deshabilitadas en el select de asignación.
   */
  blockedAssets?: Set<string>;
  index?: number;
  eligibilityLight?: ComplianceLight;
  /** Módulo Cumplimiento encendido: decide si el aviso enlaza a su pantalla. */
  complianceEnabled?: boolean;
  /** Resalta la tarjeta (p. ej. el viaje recien creado desde "Nuevo viaje"); se calcula en el servidor. */
  highlighted?: boolean;
  /** Listas para corregir el viaje; solo se cargan para quien puede hacerlo. */
  customers?: CatalogOption[];
  serviceTypes?: CatalogOption[];
  /** ADR-058: solo una empresa de demostración ve estimaciones simuladas. */
  isDemo?: boolean;
  /** Hay un proveedor que puede estimar para esta empresa. */
  canCalculateRoute?: boolean;
  /** Documentos que frenan el despacho de este viaje. */
  blockers?: TripBlocker[];
  /** Contenedores y carga peligrosa enlazados al viaje. */
  linkedCargo?: TripCargo;
  hazmatModuleEnabled?: boolean;
}) {
  const next = nextStatuses(trip.status, role);
  const exceptions = exceptionStatuses(trip.status, role);
  // Cada formulario sale solo a quien su acción acepta (AUTZ-07); quien autoriza sigue siendo el servidor.
  const canAssign = ASSIGNABLE_TRIP_STATUSES.includes(trip.status) && hasPermission(role, "tenant.trips.assign");
  const canManageRoute = hasPermission(role, "tenant.routes.manage");
  const canEditStops = canManageRoute && CORRECTABLE_TRIP_STATUSES.includes(trip.status);
  const stops = trip.stops ?? [];
  const estimates = (trip.routeEstimates ?? []).filter(
    (estimate) => estimate.status !== "STALE" && (isDemo || estimate.provider === "GOOGLE_ROUTES"),
  );
  const canEstimateRoute =
    canManageRoute && canCalculateRoute && stops.filter((stop) => stop.latitude != null && stop.longitude != null).length >= 2;
  const canSuggestDriver = hasPermission(role, "tenant.driverSuggestions.manage");
  const suggestion = latestSuggestion(trip.driverRecommendations ?? []);
  const pending = pendingSuggestion(trip.driverRecommendations ?? []);
  const canApproveEvidence = hasPermission(role, "tenant.evidence.approve");
  const canReassignInRoute =
    IN_ROUTE_REASSIGNABLE_STATUSES.includes(trip.status) && hasPermission(role, "tenant.trips.reassignInRoute");
  const assignmentSpans = trip.assignments.map((row) => ({ createdAt: row.createdAt, driverUserId: row.driver.userId }));
  const assignmentNotes = trip.assignments.find((row) => row.active)?.notes?.trim() ?? "";
  const activeDrivers = drivers.filter((driver) => driver.status !== "INACTIVE");
  // Un conductor dado de baja no se ofrece; si era el elegido, se pide elegir en vez de marcar otro sin avisar.
  const driverChoice = (wanted: string | null | undefined) =>
    wanted && !activeDrivers.some((driver) => driver.id === wanted)
      ? { defaultValue: "", placeholder: "Elija el conductor" }
      : { defaultValue: wanted ?? "" };
  const canReschedule =
    RESCHEDULABLE_TRIP_STATUSES.includes(trip.status) && hasPermission(role, "tenant.trips.reschedule");
  const canSetEta =
    ETA_EDITABLE_TRIP_STATUSES.includes(trip.status) && hasPermission(role, "tenant.trips.eta");
  const correction =
    customers && serviceTypes && CORRECTABLE_TRIP_STATUSES.includes(trip.status) && hasPermission(role, "tenant.trips.create")
      ? { customers, serviceTypes }
      : null;
  const proofDocuments = trip.proof ? trip.documents.filter((document) => document.proofId === trip.proof?.id) : [];
  const canViewEvidence = hasPermission(role, "tenant.evidence.view");
  const canAttachPhoto = trip.status !== "CANCELLED" && hasPermission(role, "tenant.trips.attach");
  const tripPhotos = canViewEvidence ? trip.documents.filter((document) => !document.proofId && isOperationsPhotoKey(document.objectKey)) : [];
  // La firma solo viaja en el HTML mientras hay algo que revisar; después queda dentro del POD.
  const signatureToReview =
    canViewEvidence && trip.proof?.status === "SUBMITTED" && trip.proof.signatureSvg.startsWith("data:image/png;base64,")
      ? trip.proof.signatureSvg
      : null;
  // Archivos de la evidencia que todavía no se liberaron (cuarentena, escaneo, rechazo): no tienen documento aún.
  // Los intentos rechazados o infectados solo importan si no hubo un reintento bueno (la evidencia reutiliza el mismo proofId).
  const proofFiles = trip.fileAttachments.filter((file) => file.proofId === trip.proof?.id);
  const proofHasAvailableFile = proofFiles.some((file) => file.status === "AVAILABLE");
  const proofPendingFiles = proofFiles.filter(
    (file) => file.status !== "AVAILABLE" && (!proofHasAvailableFile || (file.status !== "REJECTED" && file.status !== "INFECTED")),
  );
  // COD-09: el mismo motivo con el que el servidor rechazaría la aprobación.
  const approvalBlock =
    trip.proof?.status === "SUBMITTED" ? proofApprovalBlock(trip.proof.id, trip.documents, trip.fileAttachments) : null;
  const requiresEquipment = trip.serviceType?.requiresEquipment ?? true;
  // Un documento que frena el despacho manda sobre el semáforo de conductor y vehículo.
  const complianceLight = tripComplianceLight(blockers.some((row) => !row.exempt) ? "ROJO" : eligibilityLight, complianceEnabled);
  const complianceBadge = complianceLight ? (
    <StatusBadge label={`Cumplimiento: ${complianceLightLabel[complianceLight]}`} tone={complianceLightTone[complianceLight]} />
  ) : null;
  const cargo = summarizeCargo(trip.serviceRequest?.cargoDetails);

  return (
    <article
      className={`anim-item grid scroll-mt-24 gap-5 rounded-xl border bg-surface p-5 shadow-xs lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] ${
        highlighted ? "border-primary ring-2 ring-primary" : "border-border"
      }`}
      data-testid={`trip-card-${trip.id}`}
      id={`trip-${trip.id}`}
      style={{ "--stagger": index } as React.CSSProperties}
    >
      {/* Resumen del servicio */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-sm font-bold tracking-tight text-foreground">{trip.reference}</h2>
          <StatusBadge label={tripStatusLabel[trip.status]} tone={tripStatusTone[trip.status]} />
          <Link className="text-xs font-semibold text-primary hover:underline" href={`/t/${tenantSlug}/trips/${trip.id}`} prefetch={false}>
            Ver ficha
          </Link>
          {dispatchPhaseOf(trip.status) ? (
            <span
              className="text-xs font-medium text-muted-foreground"
              data-testid={`trip-phase-${trip.id}`}
              title={`Cliente ve: ${tripStateLayers(trip.status).customer} · Estado técnico: ${trip.status}`}
            >
              Fase: {tripStateLayers(trip.status).phase}
            </span>
          ) : null}
          {complianceBadge && complianceEnabled ? (
            <Link className="inline-flex" href={`/t/${tenantSlug}/compliance`} title="Ver cumplimiento">
              {complianceBadge}
            </Link>
          ) : (
            complianceBadge
          )}
        </div>
        <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
          <User aria-hidden className="size-3.5 shrink-0" />
          {trip.customerAccount.name}
        </p>
        <TripDocumentBlockers blockers={blockers} tripId={trip.id} />
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-sunken/70 px-3 py-2.5 text-sm font-medium text-foreground">
          <MapPin aria-hidden className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 break-words">{trip.origin}</span>
          <ArrowRight aria-hidden className="size-4 shrink-0 text-faint-foreground" />
          <span className="min-w-0 break-words">{trip.destination}</span>
        </div>
        {trip.serviceRequest?.customerNotes ? (
          // COD-03: lo que el cliente pidió o respondió debe verlo quien despacha.
          <p className="mt-3 whitespace-pre-line rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground" data-testid={`trip-customer-notes-${trip.id}`}>
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Instrucciones del cliente</span>
            {trip.serviceRequest.customerNotes}
          </p>
        ) : null}
        {assignmentNotes ? (
          <p className="mt-3 whitespace-pre-line rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground" data-testid={`trip-assignment-notes-${trip.id}`}>
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Notas de asignación</span>
            {assignmentNotes}
          </p>
        ) : null}
        <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-2 sm:block">
            <dt className="text-muted-foreground">Programado</dt>
            <dd className="font-medium tabular-nums text-foreground">{formatDate(trip.scheduledAt)}</dd>
          </div>
          <div className="flex justify-between gap-2 sm:block">
            <dt className="text-muted-foreground">Llegada estimada</dt>
            <dd className="font-medium tabular-nums text-foreground" data-testid={`trip-eta-${trip.id}`}>
              {trip.eta ? formatDate(trip.eta) : "Sin indicar"}
            </dd>
          </div>
          <div className="flex justify-between gap-2 sm:block">
            <dt className="text-muted-foreground">Conductor</dt>
            <dd className="font-medium text-foreground">{trip.driver?.name ?? "Sin asignar"}</dd>
          </div>
          <div className="flex justify-between gap-2 sm:block">
            <dt className="text-muted-foreground">Vehículo</dt>
            <dd className="font-medium text-foreground">
              {trip.vehicle ? assetLabel(trip.vehicle.code, trip.vehicle.type, trip.vehicle.plate) : "Sin unidad"}
            </dd>
          </div>
          <div className="flex justify-between gap-2 sm:block">
            <dt className="text-muted-foreground">Equipo</dt>
            <dd className="font-medium text-foreground">
              {trip.equipment ? assetLabel(trip.equipment.code, trip.equipment.type) : requiresEquipment ? "Sin asignar" : "No necesario"}
            </dd>
          </div>
        </dl>
        {cargo ? (
          <ul aria-label="Datos de la carga" className="mt-3 grid gap-1 text-sm text-muted-foreground">
            {cargo.container ? <li>Contenedor: {cargo.container}</li> : null}
            {cargo.booking ? <li>Booking: {cargo.booking}</li> : null}
            {cargo.contact ? <li>Contacto en sitio: {cargo.contact}</li> : null}
          </ul>
        ) : null}
        <TripLinkedCargo
          cargo={linkedCargo}
          linkHazmat={hazmatModuleEnabled}
          showContainers={hasPermission(role, "tenant.containers.view")}
          showHazmat={hasPermission(role, "tenant.hazmat.view")}
          tenantSlug={tenantSlug}
          tripId={trip.id}
        />
        {trip.events.length ? (
          <div className="mt-4 border-t border-border pt-3.5">
            <p className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-faint-foreground">Últimos hitos</p>
            <Timeline>
              {trip.events.map((event, eventIndex) => (
                <TimelineItem
                  isLast={eventIndex === trip.events.length - 1}
                  key={event.id}
                  meta={event.reason ? `${formatDateShort(event.createdAt)} · Motivo: ${event.reason}` : formatDateShort(event.createdAt)}
                  title={isRescheduleEvent(event) ? "Reprogramado" : isInRouteReassignEvent(event) || isCorrectionEvent(event) ? event.note : tripStatusLabel[event.toStatus]}
                  tone={tripStatusTone[event.toStatus]}
                />
              ))}
            </Timeline>
          </div>
        ) : null}
      </div>

      {/* Acciones permitidas segun estado */}
      <div className="grid content-start gap-3">
        {canAssign ? (
          <ActionForm
            action={assignTripAction.bind(null, tenantSlug)}
            className="grid gap-2.5 rounded-lg border border-border bg-surface-sunken/60 p-3.5"
          >
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Truck aria-hidden className="size-3.5" />
              Asignación de recursos
            </p>
            <input name="tripId" type="hidden" value={trip.id} />
            <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-1">
              <SelectField defaultValue={trip.vehicleId ?? ""} label="Vehículo" name="vehicleId">
                {vehicles.map((vehicle) => {
                  const isBlocked = blockedAssets?.has(`VEHICULO:${normalizeFleetCode(vehicle.code)}`) ?? false;
                  return (
                    <option disabled={isBlocked} key={vehicle.id} value={vehicle.id}>
                      {assetLabel(vehicle.code, vehicle.type, vehicle.plate)}
                      {isBlocked ? " · en mantenimiento" : ""}
                    </option>
                  );
                })}
              </SelectField>
              <SelectField defaultValue={trip.equipmentId ?? ""} label="Equipo" name="equipmentId">
                {requiresEquipment ? null : <option value="">Sin equipo</option>}
                {equipment.map((item) => {
                  const isBlocked = blockedAssets?.has(`EQUIPO:${normalizeFleetCode(item.code)}`) ?? false;
                  return (
                    <option disabled={isBlocked} key={item.id} value={item.id}>
                      {assetLabel(item.code, item.type)}
                      {isBlocked ? " · en mantenimiento" : ""}
                    </option>
                  );
                })}
              </SelectField>
              <SelectField {...driverChoice(trip.driverId ?? pending?.driverId)} label="Conductor" name="driverId">
                {activeDrivers.map((driver) => (
                  <option key={driver.id} value={driver.id}>
                    {assetLabel(driver.code, driver.name)}
                    {pending?.driverId === driver.id ? " · recomendado" : ""}
                  </option>
                ))}
              </SelectField>
            </div>
            {pending ? (
              <Field
                help="Solo si elige a alguien distinto del recomendado."
                label="Motivo para no seguir la recomendación"
                maxLength={1000}
                name="overrideReason"
                required={false}
              />
            ) : null}
            <TextArea defaultValue={assignmentNotes} label="Notas de asignación" name="notes" rows={1} />
            <SubmitButton>Asignar</SubmitButton>
          </ActionForm>
        ) : null}

        {canReassignInRoute ? (
          <Collapsible icon={<Truck />} summary="Cambiar unidad o conductor">
            <ActionForm action={reassignInRouteAction.bind(null, tenantSlug)} className="grid gap-2.5">
              <input name="tripId" type="hidden" value={trip.id} />
              <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-1">
                <SelectField defaultValue={trip.vehicleId ?? ""} label="Vehículo" name="vehicleId">
                  {vehicles.map((vehicle) => {
                    const isBlocked = blockedAssets?.has(`VEHICULO:${normalizeFleetCode(vehicle.code)}`) ?? false;
                    return (
                      <option disabled={isBlocked} key={vehicle.id} value={vehicle.id}>
                        {assetLabel(vehicle.code, vehicle.type, vehicle.plate)}
                        {isBlocked ? " · en mantenimiento" : ""}
                      </option>
                    );
                  })}
                </SelectField>
                <SelectField defaultValue={trip.equipmentId ?? ""} label="Equipo" name="equipmentId">
                  {requiresEquipment ? null : <option value="">Sin equipo</option>}
                  {equipment.map((item) => {
                    const isBlocked = blockedAssets?.has(`EQUIPO:${normalizeFleetCode(item.code)}`) ?? false;
                    return (
                      <option disabled={isBlocked} key={item.id} value={item.id}>
                        {assetLabel(item.code, item.type)}
                        {isBlocked ? " · en mantenimiento" : ""}
                      </option>
                    );
                  })}
                </SelectField>
                <SelectField {...driverChoice(trip.driverId)} label="Conductor" name="driverId">
                  {activeDrivers.map((driver) => (
                    <option key={driver.id} value={driver.id}>
                      {assetLabel(driver.code, driver.name)}
                    </option>
                  ))}
                </SelectField>
              </div>
              <TextArea
                help="Obligatorio e interno: el cliente no lo ve. El viaje sigue en el mismo estado y el conductor anterior deja de verlo."
                label="Por qué se cambia"
                name="reason"
                required
                rows={2}
              />
              <SubmitButton variant="secondary">Guardar el cambio</SubmitButton>
            </ActionForm>
          </Collapsible>
        ) : null}

        {canSetEta ? (
          <Collapsible icon={<CalendarClock />} summary="Indicar hora de llegada">
            <ActionForm action={setTripEtaAction.bind(null, tenantSlug)} className="grid gap-2.5">
              <input name="tripId" type="hidden" value={trip.id} />
              <Field
                defaultValue={trip.eta ? toTenantLocalInput(trip.eta) : ""}
                help="Hora de Panamá. La ve el cliente. Déjela vacía para quitarla."
                key={trip.eta?.toISOString() ?? "sin-eta"}
                label="Hora estimada de llegada"
                name="eta"
                required={false}
                type="datetime-local"
              />
              <SubmitButton variant="secondary">Guardar hora de llegada</SubmitButton>
            </ActionForm>
          </Collapsible>
        ) : null}

        {next.length ? (
          <ActionForm
            action={transitionTripAction.bind(null, tenantSlug)}
            className="grid gap-2.5 rounded-lg border border-border bg-surface-sunken/60 p-3.5"
          >
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <ClipboardCheck aria-hidden className="size-3.5" />
              Avance de estado
            </p>
            <input name="tripId" type="hidden" value={trip.id} />
            <input name="note" type="hidden" value="Avance registrado desde centro de control." />
            <div className="flex flex-wrap items-end gap-2.5">
              <SelectField className="min-w-44 flex-1" label="Siguiente estado" name="nextStatus">
                {next.map((status) => (
                  <option key={status} value={status}>
                    {tripStatusLabel[status]}
                  </option>
                ))}
              </SelectField>
              <SubmitButton variant="secondary">Avanzar</SubmitButton>
            </div>
          </ActionForm>
        ) : null}

        {correction ? (
          <Collapsible icon={<Pencil />} summary="Corregir datos del viaje">
            <ActionForm action={correctTripAction.bind(null, tenantSlug)} className="grid gap-2.5">
              <input name="tripId" type="hidden" value={trip.id} />
              <Field defaultValue={trip.origin} key={`o-${trip.origin}`} label="Origen" maxLength={FIELD_LIMITS.trip.origin.max} name="origin" />
              <Field
                defaultValue={trip.destination}
                key={`d-${trip.destination}`}
                label="Destino"
                maxLength={FIELD_LIMITS.trip.destination.max}
                name="destination"
              />
              <SelectField defaultValue={trip.customerAccountId} key={`c-${trip.customerAccountId}`} label="Cliente" name="customerAccountId">
                {correction.customers
                  .filter((item) => item.active || item.id === trip.customerAccountId)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </SelectField>
              <SelectField defaultValue={trip.serviceTypeId} key={`s-${trip.serviceTypeId}`} label="Tipo de servicio" name="serviceTypeId">
                {correction.serviceTypes
                  .filter((item) => item.active || item.id === trip.serviceTypeId)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </SelectField>
              <Field
                defaultValue={durationHoursValue(trip.expectedDuration)}
                help={TRIP_DURATION_HELP}
                key={`h-${trip.expectedDuration}`}
                label="Duración estimada (horas)"
                max={TRIP_DURATION_HOURS.max}
                min={TRIP_DURATION_HOURS.min}
                name="durationHours"
                required={false}
                step="any"
                type="number"
              />
              <p className="text-[11px] text-muted-foreground">
                Solo antes de que el viaje salga. El cliente y el tipo de servicio no se cambian si ya hay cobro, movimientos o evidencia.
              </p>
              <SubmitButton variant="secondary">Guardar la corrección</SubmitButton>
            </ActionForm>
          </Collapsible>
        ) : null}

        {canReschedule ? (
          <Collapsible icon={<CalendarClock />} summary="Reprogramar">
            <ActionForm action={rescheduleTripAction.bind(null, tenantSlug)} className="grid gap-2.5">
              <input name="tripId" type="hidden" value={trip.id} />
              <Field
                defaultValue={toTenantLocalInput(trip.scheduledAt)}
                label="Nueva fecha y hora"
                name="scheduledAt"
                required
                type="datetime-local"
              />
              <TextArea
                help="Obligatorio e interno: el cliente solo ve la fecha nueva. El conductor y la unidad se conservan."
                label="Por qué se reprograma"
                name="reason"
                required
                rows={2}
              />
              <SubmitButton variant="secondary">Guardar la fecha nueva</SubmitButton>
            </ActionForm>
          </Collapsible>
        ) : null}

        {exceptions.length ? (
          <Collapsible icon={<Ban />} summary="Cancelar o registrar excepción" tone="warning">
            <ActionForm action={transitionTripAction.bind(null, tenantSlug)} className="grid gap-2.5">
              <input name="tripId" type="hidden" value={trip.id} />
              <TripExceptionFields
                options={exceptions.map((status) => ({ value: status, label: exceptionActionLabel[status] ?? tripStatusLabel[status] }))}
                reference={trip.reference}
              />
            </ActionForm>
          </Collapsible>
        ) : null}

        {canAttachPhoto || tripPhotos.length > 0 ? (
          <Collapsible icon={<FileCheck2 />} summary={tripPhotos.length ? `Fotos del viaje (${tripPhotos.length})` : "Fotos del viaje"}>
            {tripPhotos.length ? (
              <ul className="mb-3 grid gap-1">
                {tripPhotos.map((document) => (
                  <li key={document.id}>
                    {/* <a> y no <Link>: cada apertura queda auditada, no debe precargarse. */}
                    <a
                      className="inline-flex min-h-10 items-center break-all text-sm font-semibold text-primary hover:underline"
                      href={`/api/t/${tenantSlug}/evidence/${document.id}`}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {document.filename}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {canAttachPhoto ? <TripPhotoForm tenantSlug={tenantSlug} tripId={trip.id} /> : null}
          </Collapsible>
        ) : null}

        {canEditStops || stops.length > 0 ? (
          <Collapsible icon={<MapPin />} summary={stops.length ? `Paradas (${stops.length})` : "Paradas"}>
            {canEditStops ? (
              <TripStopsForm
                stops={stops.map((stop) => ({
                  id: stop.id,
                  type: stop.type ?? "DELIVERY",
                  label: stop.label ?? "",
                  addressText: stop.addressText ?? "",
                  contactName: stop.contactName ?? "",
                  contactPhone: stop.contactPhone ?? "",
                  instructions: stop.instructions ?? "",
                  location: stop.latitude != null && stop.longitude != null ? formatCoordinates(stop.latitude, stop.longitude) : "",
                }))}
                tenantSlug={tenantSlug}
                tripId={trip.id}
              />
            ) : (
              <ol className="grid gap-1.5 text-sm">
                {stops.map((stop) => (
                  <li key={stop.id}>
                    <span className="font-semibold text-foreground">{TRIP_STOP_TYPE_LABEL[stop.type]}</span>
                    <span className="text-muted-foreground"> · {stop.label ? `${stop.label}, ` : ""}{stop.addressText}</span>
                  </li>
                ))}
              </ol>
            )}
          </Collapsible>
        ) : null}

        {/* Estimacion de ruta: solo si hay una que se pueda mostrar o calcular. */}
        {canEstimateRoute || estimates.length > 0 ? (
        <Collapsible icon={<Route />} summary="Estimación de ruta">
          {estimates.length > 0 ? (
            <div className="grid gap-2 text-sm">
              {(() => {
                const latest = estimates[estimates.length - 1];
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Estado</span>
                      <StatusBadge
                        label={latest.status === "ESTIMATED" ? "Estimado" : latest.status === "FAILED" ? "Error" : "No solicitado"}
                        tone={latest.status === "ESTIMATED" ? "success" : latest.status === "FAILED" ? "danger" : "neutral"}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Proveedor</span>
                      <span className="font-medium text-foreground">{latest.provider}</span>
                    </div>
                    {latest.distanceMeters != null ? (
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Distancia</span>
                        <span className="font-mono font-medium text-foreground">
                          {(latest.distanceMeters / 1000).toFixed(1)} km
                        </span>
                      </div>
                    ) : null}
                    {latest.durationSeconds != null ? (
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Duración estimada</span>
                        <span className="font-mono font-medium text-foreground">
                          {Math.ceil(latest.durationSeconds / 60)} min
                        </span>
                      </div>
                    ) : null}
                    {latest.trafficDurationSeconds != null ? (
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Con trafico</span>
                        <span className="font-mono font-medium text-foreground">
                          {Math.ceil(latest.trafficDurationSeconds / 60)} min
                        </span>
                      </div>
                    ) : null}
                    {latest.routeSummary ? (
                      <p className="mt-1 text-xs text-faint-foreground">{latest.routeSummary}</p>
                    ) : null}
                    {latest.safeErrorMessage ? (
                      <p className="mt-1 text-xs text-danger-strong">{latest.safeErrorMessage}</p>
                    ) : null}
                  </>
                );
              })()}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Sin estimación de ruta todavía.</p>
          )}
          {canEstimateRoute ? (
            <ActionForm action={calculateRouteEstimateAction} className="mt-3">
              <input name="tenantSlug" type="hidden" value={tenantSlug} />
              <input name="tripId" type="hidden" value={trip.id} />
              <SubmitButton variant="secondary">
                {estimates.length > 0 ? "Recalcular ruta" : "Calcular estimación"}
              </SubmitButton>
            </ActionForm>
          ) : null}
        </Collapsible>
        ) : null}

        {/* Recomendacion de conductor */}
        <Collapsible icon={<Brain />} summary="Recomendación de conductor">
          {suggestion ? (
            <div className="rounded-lg border border-border bg-surface-sunken/50 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">{suggestion.recommendationTitle}</span>
                <StatusBadge
                  label={suggestion.riskLevel === "LOW" ? "Bajo" : suggestion.riskLevel === "MEDIUM" ? "Medio" : "Alto"}
                  tone={suggestion.riskLevel === "LOW" ? "success" : suggestion.riskLevel === "MEDIUM" ? "warning" : "danger"}
                />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{suggestion.explanation}</p>
              <div className="mt-1.5 flex items-center gap-2 text-xs text-faint-foreground">
                <span className="font-mono">Score: {suggestion.score}</span>
                <StatusBadge
                  label={
                    suggestion.status === "GENERATED" ? (pending ? "Pendiente" : "Sin candidato")
                      : suggestion.status === "ACCEPTED" ? "Aceptada"
                      : suggestion.status === "OVERRIDDEN" ? "No seguida"
                      : "Descartada"
                  }
                  tone={suggestion.status === "ACCEPTED" ? "success" : suggestion.status === "OVERRIDDEN" ? "warning" : "info"}
                />
              </div>
              {suggestion.overrideReason ? <p className="mt-1.5 text-xs text-foreground">Motivo: {suggestion.overrideReason}</p> : null}
              {pending && canSuggestDriver ? (
                <>
                  {canAssign ? (
                    <p className="mt-2 text-xs text-foreground">
                      Para aceptarla, asigne a ese conductor en «Asignación de recursos».
                    </p>
                  ) : null}
                  <ActionForm action={dismissDriverRecommendationAction.bind(null, tenantSlug)} className="mt-2">
                    <input name="recommendationId" type="hidden" value={pending.id} />
                    <SubmitButton variant="secondary">Descartar recomendación</SubmitButton>
                  </ActionForm>
                </>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {canSuggestDriver ? "Genere una recomendación para asistir en la asignación de conductor." : "Sin recomendación todavía."}
            </p>
          )}
          {canSuggestDriver ? (
            <ActionForm action={generateDriverRecommendationAction} className="mt-3">
              <input name="tenantSlug" type="hidden" value={tenantSlug} />
              <input name="tripId" type="hidden" value={trip.id} />
              <SubmitButton variant="secondary">Generar recomendación</SubmitButton>
            </ActionForm>
          ) : null}
        </Collapsible>

        {canReportIncidents(role) ? (
          <Collapsible icon={<TriangleAlert />} summary="Registrar incidencia" tone="warning">
            <OperationsIncidentForm
              action={reportIncidentAction.bind(null, tenantSlug)}
              requiresReview={!hasPermission(role, "tenant.incidents.publishMessage")}
              tripId={trip.id}
            />
          </Collapsible>
        ) : null}

        {trip.proof ? (
          <div className="grid gap-2.5 rounded-lg border border-success/30 bg-success-soft/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-success-strong">
                <FileCheck2 aria-hidden className="size-4" />
                Evidencia de entrega
              </p>
              <StatusBadge label={proofStatusLabel[trip.proof.status]} tone={proofStatusTone[trip.proof.status]} />
            </div>
            <p className="text-sm text-success-strong">
              Receptor: <span className="font-semibold">{trip.proof.receiverName}</span>
            </p>
            {trip.proof.observation ? (
              <p className="text-sm break-words text-success-strong">Observación: {trip.proof.observation}</p>
            ) : null}
            {signatureToReview ? (
              <figure className="grid gap-1">
                <figcaption className="text-xs font-semibold text-success-strong">Firma del receptor</figcaption>
                {/* Data URL ya guardada en la prueba: next/image no aporta nada aquí. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  alt={`Firma de ${trip.proof.receiverName}`}
                  className="max-h-28 w-full max-w-xs rounded-md border border-border bg-white object-contain"
                  src={signatureToReview}
                />
              </figure>
            ) : null}
            {trip.proof.status === "REJECTED" && trip.proof.rejectionReason ? (
              <p className="flex items-start gap-1.5 text-sm text-danger-strong">
                <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                Motivo del rechazo: {trip.proof.rejectionReason}
              </p>
            ) : null}
            {proofDocuments.length ? (
              <ul className="grid gap-1 text-xs text-success-strong/90">
                {proofDocuments.map((document) => (
                  <li className="flex min-w-0 items-center justify-between gap-2" key={document.id}>
                    <span className="min-w-0 truncate font-mono">{document.filename}</span>
                    {wasUploadedAfterChange(assignmentSpans, document) ? <StatusBadge label="Subida tras el cambio" tone="warning" /> : null}
                    {canViewEvidence ? (
                      // <a> y no <Link>: cada apertura queda auditada, no debe precargarse.
                      <a
                        aria-label={`${document.mimeType.startsWith("image/") ? "Ver foto" : "Descargar"} ${document.filename}`}
                        className={buttonStyles({ variant: "secondary", size: "sm", className: "shrink-0" })}
                        href={`/api/t/${tenantSlug}/evidence/${document.id}`}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {document.mimeType.startsWith("image/") ? "Ver foto" : "Descargar"}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {proofPendingFiles.length ? (
              <div className="grid gap-1.5 rounded-md border border-warning/30 bg-warning-soft/60 p-2.5" data-testid="proof-pending-files">
                <p className="text-xs font-semibold text-warning-strong">Archivos de la evidencia sin liberar</p>
                <ul className="grid gap-1 text-xs">
                  {proofPendingFiles.map((file) => (
                    <li className="flex flex-wrap items-center justify-between gap-2" key={file.id}>
                      <span className="truncate font-mono">{file.filename}</span>
                      <StatusBadge label={fileStatusLabel[file.status]} tone={fileStatusTone[file.status]} />
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  Un archivo se libera cuando termina la revisión de seguridad. Si queda rechazado o infectado, pida al conductor otra fotografía.
                </p>
              </div>
            ) : null}
            {trip.proof.status === "SUBMITTED" && canApproveEvidence ? (
              <>
                {/* Texto fijo y no `Alert`: no debe interrumpir al lector en cada visita. */}
                {approvalBlock ? (
                  <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-strong" data-testid="proof-approval-block">
                    {approvalBlock}
                  </p>
                ) : null}
                <ActionForm action={approveProofAction.bind(null, tenantSlug)} className="grid gap-2">
                  <input name="tripId" type="hidden" value={trip.id} />
                  <SubmitButton className="w-full" disabled={approvalBlock !== null} variant="success">
                    Aprobar evidencia y generar POD
                  </SubmitButton>
                </ActionForm>
                <Collapsible icon={<CircleAlert />} summary="Rechazar evidencia">
                  <ActionForm action={rejectProofAction.bind(null, tenantSlug)} className="grid gap-2.5">
                    <input name="tripId" type="hidden" value={trip.id} />
                    <TextArea
                      help="El conductor deberá volver a capturar la evidencia."
                      label="Motivo del rechazo"
                      name="reason"
                      required
                    />
                    <SubmitButton variant="danger">Rechazar evidencia</SubmitButton>
                  </ActionForm>
                </Collapsible>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}
