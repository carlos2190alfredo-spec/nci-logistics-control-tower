import Link from "next/link";
import { notFound } from "next/navigation";
import { DollarSign, FileCheck2, History, MapPin, Package, Radiation, Route as RouteIcon, TriangleAlert, Truck } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  DefinitionList,
  EmptyState,
  PageHeader,
  StatusBadge,
  Timeline,
  TimelineItem,
} from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { summarizeCargo } from "@/lib/domain/cargo-summary";
import { incidentDueAt, isIncidentFinished } from "@/lib/domain/incident-followup";
import { isInRouteReassignEvent } from "@/lib/domain/reassign";
import { isRescheduleEvent } from "@/lib/domain/reschedule";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { isCorrectionEvent } from "@/lib/domain/trip-correction";
import { TRIP_STOP_TYPE_LABEL } from "@/lib/domain/trip-stops";
import { formatMinor } from "@/lib/finance/billing";
import { assetLabel } from "@/lib/fleet/asset-label";
import { requireTenantPermission } from "@/lib/server/auth";
import { getEnabledModules } from "@/lib/server/modules";
import { getTripDetail, type TripDetail } from "@/lib/server/trip-detail-data";
import { containerStatusLabel, containerStatusTone } from "@/lib/ui/containers";
import { financialCategoryLabel, financialKindLabel } from "@/lib/ui/finance";
import { hazmatStatusLabel, hazmatStatusTone } from "@/lib/ui/hazmat";
import {
  incidentPriorityLabel,
  incidentPriorityTone,
  incidentStatusLabel,
  incidentStatusTone,
  priorityLabel,
  proofStatusLabel,
  proofStatusTone,
  tenantRoleLabel,
  tripStatusLabel,
  tripStatusTone,
} from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ficha del viaje" };

function fileLabel(file: NonNullable<TripDetail["files"]>[number], index: number) {
  if (!file.proofId) return `Foto adjunta ${index + 1}`;
  return file.mimeType === "application/pdf" ? "Descargar POD" : `Ver evidencia ${index + 1}`;
}

/** Ficha de un viaje, abierto, cerrado o cancelado. Solo consulta: las acciones siguen en Viajes activos. */
export default async function TripDetailPage({ params }: { params: Promise<{ tenantSlug: string; tripId: string }> }) {
  const { tenantSlug, tripId } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const modules = await getEnabledModules(tenant.id);
  const trip = await getTripDetail({ tenantId: tenant.id, role: membership.role }, tripId, modules);
  if (!trip) notFound();

  const base = `/t/${tenantSlug}`;
  const finished = TERMINAL_TRIP_STATUSES.includes(trip.status);
  const cargo = summarizeCargo(trip.serviceRequest?.cargoDetails);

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
            finished ? null : (
              <Link className={buttonStyles({ size: "md", variant: "outline" })} href={`${base}/trips?viaje=${trip.id}#trip-${trip.id}`}>
                Abrir en Viajes activos
              </Link>
            )
          }
          breadcrumbs={[
            { label: tenant.name, href: base },
            finished ? { label: "Historial", href: `${base}/history` } : { label: "Viajes activos", href: `${base}/trips` },
            { label: trip.reference },
          ]}
          description={`${trip.customerAccount.name} · ${trip.origin} → ${trip.destination}`}
          meta={<StatusBadge label={tripStatusLabel[trip.status]} tone={tripStatusTone[trip.status]} />}
          title={trip.reference}
        />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="grid min-w-0 content-start gap-6">
            <Card>
              <CardHeader icon={<RouteIcon />} title="Servicio" />
              <div className="mt-4">
                <DefinitionList
                  items={[
                    { term: "Cliente", description: trip.customerAccount.name },
                    { term: "Tipo de servicio", description: trip.serviceType.name },
                    { term: "Origen", description: trip.origin },
                    { term: "Destino", description: trip.destination },
                    { term: "Programado", description: formatDate(trip.scheduledAt) },
                    { term: "Llegada estimada", description: trip.eta ? formatDate(trip.eta) : null },
                    { term: "Solicitud", description: trip.serviceRequest?.reference, mono: true },
                    { term: "Prioridad", description: trip.serviceRequest ? priorityLabel[trip.serviceRequest.priority as keyof typeof priorityLabel] : null },
                    { term: "Conductor", description: trip.driver ? assetLabel(trip.driver.code, trip.driver.name) : null },
                    { term: "Vehículo", description: trip.vehicle ? assetLabel(trip.vehicle.code, trip.vehicle.type, trip.vehicle.plate) : null },
                    {
                      term: "Equipo",
                      description: trip.equipment
                        ? assetLabel(trip.equipment.code, trip.equipment.type, trip.equipment.plate)
                        : trip.serviceType.requiresEquipment
                          ? null
                          : "No necesario",
                    },
                    { term: "Contenedor", description: cargo?.container },
                    { term: "Booking", description: cargo?.booking },
                    { term: "Contacto en sitio", description: cargo?.contact },
                  ]}
                />
              </div>
              {trip.serviceRequest?.customerNotes ? (
                <p className="mt-4 whitespace-pre-line rounded-lg border border-border px-3 py-2 text-sm text-foreground">
                  <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Instrucciones del cliente</span>
                  {trip.serviceRequest.customerNotes}
                </p>
              ) : null}
            </Card>

            {trip.stops.length ? (
              <Card>
                <CardHeader icon={<MapPin />} title="Paradas" />
                <ol className="mt-4 grid gap-2 text-sm">
                  {trip.stops.map((stop) => (
                    <li key={stop.id}>
                      <span className="font-semibold text-foreground">{TRIP_STOP_TYPE_LABEL[stop.type]}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {stop.label ? `${stop.label}, ` : ""}
                        {stop.addressText}
                      </span>
                    </li>
                  ))}
                </ol>
              </Card>
            ) : null}

            <Card>
              <CardHeader icon={<History />} title="Recorrido del viaje" />
              <div className="mt-4">
                {trip.events.length ? (
                  <Timeline>
                    {trip.events.map((event, index) => {
                      const titled = isRescheduleEvent(event)
                        ? "Reprogramado"
                        : (isInRouteReassignEvent(event) || isCorrectionEvent(event)) && event.note
                          ? event.note
                          : tripStatusLabel[event.toStatus];
                      return (
                        <TimelineItem
                          description={event.note && event.note !== titled ? event.note : undefined}
                          isLast={index === trip.events.length - 1}
                          key={event.id}
                          meta={event.reason ? `${formatDate(event.createdAt)} · Motivo: ${event.reason}` : formatDate(event.createdAt)}
                          title={titled}
                          tone={tripStatusTone[event.toStatus]}
                        />
                      );
                    })}
                  </Timeline>
                ) : (
                  <EmptyState compact icon={<History />} title="Sin movimientos registrados" />
                )}
              </div>
            </Card>

            <Card>
              <CardHeader icon={<TriangleAlert />} title="Incidencias" />
              <div className="mt-4 grid gap-3">
                {trip.incidents.length ? (
                  trip.incidents.map((incident) => (
                    <div className="rounded-lg border border-border p-3 text-sm" key={incident.id}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">{incident.category}</span>
                        <StatusBadge label={incidentPriorityLabel[incident.priority]} tone={incidentPriorityTone[incident.priority]} />
                        <StatusBadge label={incidentStatusLabel[incident.status]} tone={incidentStatusTone[incident.status]} />
                      </div>
                      <p className="mt-1.5 whitespace-pre-line text-foreground">{incident.internalDescription}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Registrada {formatDate(incident.createdAt)}
                        {isIncidentFinished(incident.status)
                          ? incident.resolvedAt
                            ? ` · Resuelta ${formatDate(incident.resolvedAt)}`
                            : ""
                          : ` · Plazo ${formatDate(incidentDueAt(incident))}`}
                      </p>
                      {incident.customerMessage ? (
                        <p className="mt-1 text-muted-foreground">
                          {incident.visibleToCustomer ? "Mensaje al cliente: " : "Mensaje sin publicar: "}
                          {incident.customerMessage}
                        </p>
                      ) : null}
                      {incident.rootCause ? <p className="mt-1 text-muted-foreground">Causa raíz: {incident.rootCause}</p> : null}
                      {incident.correctiveAction ? <p className="mt-1 text-muted-foreground">Medidas correctivas: {incident.correctiveAction}</p> : null}
                      {incident.resolution ? <p className="mt-1 text-muted-foreground">Nota de seguimiento: {incident.resolution}</p> : null}
                    </div>
                  ))
                ) : (
                  <EmptyState compact icon={<TriangleAlert />} title="Sin incidencias" />
                )}
              </div>
            </Card>
          </div>

          <div className="grid min-w-0 content-start gap-6">
            <Card data-testid="trip-detail-delivery">
              <CardHeader icon={<FileCheck2 />} title="Entrega" />
              <div className="mt-4">
                {trip.proof ? (
                  <>
                    <StatusBadge label={proofStatusLabel[trip.proof.status]} tone={proofStatusTone[trip.proof.status]} />
                    <DefinitionList
                      className="mt-3"
                      items={[
                        { term: "Receptor", description: trip.proof.receiverName },
                        { term: "Entregado", description: formatDate(trip.proof.deliveredAt) },
                        { term: "Aprobado", description: trip.proof.approvedAt ? formatDate(trip.proof.approvedAt) : null },
                        { term: "Observación", description: trip.proof.observation },
                        ...(trip.proof.status === "REJECTED" ? [{ term: "Motivo del rechazo", description: trip.proof.rejectionReason }] : []),
                      ]}
                    />
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">Todavía no se ha registrado la entrega.</p>
                )}
                {trip.files?.length ? (
                  <ul className="mt-3 flex flex-wrap gap-x-4">
                    {trip.files.map((file, index) => (
                      <li key={file.id}>
                        {/* <a> y no <Link>: cada apertura queda auditada, no debe precargarse. */}
                        <a
                          className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline"
                          href={`/api/t/${tenantSlug}/evidence/${file.id}`}
                          rel="noopener noreferrer"
                          target="_blank"
                        >
                          {fileLabel(file, index)}
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {trip.files === null ? <p className="mt-3 text-xs text-muted-foreground">Su rol no abre las fotos ni los archivos de la entrega.</p> : null}
              </div>
            </Card>

            <Card>
              <CardHeader icon={<Truck />} title="Asignaciones" />
              <div className="mt-4 grid gap-3">
                {trip.assignments.length ? (
                  trip.assignments.map((row) => (
                    <div className="rounded-lg border border-border p-3 text-sm" key={row.id}>
                      <p className="font-semibold text-foreground">
                        {assetLabel(row.driver.code, row.driver.name)}
                        {row.active ? <span className="ml-2 text-xs font-medium text-primary">Vigente</span> : null}
                      </p>
                      <p className="text-muted-foreground">
                        Vehículo {assetLabel(row.vehicle.code, row.vehicle.plate)}
                        {row.equipment ? ` · Equipo ${assetLabel(row.equipment.code, row.equipment.plate)}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(row.createdAt)}
                        {row.assignedById && trip.assignedByName.has(row.assignedById) ? ` · ${trip.assignedByName.get(row.assignedById)}` : ""}
                      </p>
                      {row.notes ? <p className="mt-1 whitespace-pre-line text-foreground">{row.notes}</p> : null}
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">Sin asignaciones registradas.</p>
                )}
              </div>
            </Card>

            {trip.containers ? (
              <Card>
                <CardHeader icon={<Package />} title="Contenedores" />
                <ul className="mt-4 grid gap-2 text-sm">
                  {trip.containers.map((container) => (
                    <li className="flex flex-wrap items-center gap-2" key={container.id}>
                      <Link className="font-mono font-semibold text-primary hover:underline" href={`${base}/containers/${container.id}`}>
                        {container.reference}
                      </Link>
                      {container.containerNumber ? <span className="text-muted-foreground">{container.containerNumber}</span> : null}
                      <StatusBadge label={containerStatusLabel[container.status]} tone={containerStatusTone[container.status]} />
                    </li>
                  ))}
                  {trip.containers.length ? null : <li className="text-muted-foreground">Sin contenedores ligados a este viaje.</li>}
                </ul>
              </Card>
            ) : null}

            {trip.hazmat ? (
              <Card>
                <CardHeader icon={<Radiation />} title="Carga peligrosa" />
                <ul className="mt-4 grid gap-2 text-sm">
                  {trip.hazmat.map((shipment) => (
                    <li className="flex flex-wrap items-center gap-2" key={shipment.id}>
                      <Link className="font-mono font-semibold text-primary hover:underline" href={`${base}/hazmat/${shipment.id}`}>
                        {shipment.reference}
                      </Link>
                      <span className="text-muted-foreground">{shipment.productName}</span>
                      <StatusBadge label={hazmatStatusLabel[shipment.status]} tone={hazmatStatusTone[shipment.status]} />
                    </li>
                  ))}
                  {trip.hazmat.length ? null : <li className="text-muted-foreground">Sin carga peligrosa en este viaje.</li>}
                </ul>
              </Card>
            ) : null}

            {trip.finance ? (
              <Card>
                <CardHeader icon={<DollarSign />} title="Cobros y costos" />
                <ul className="mt-4 grid gap-2 text-sm">
                  {trip.finance.entries.map((entry) => (
                    <li className={`flex flex-wrap justify-between gap-2 ${entry.voidedAt ? "text-muted-foreground line-through" : "text-foreground"}`} key={entry.id}>
                      <span>
                        {financialKindLabel[entry.kind]} · {financialCategoryLabel[entry.category]}
                        {entry.voidedAt ? " (anulada)" : ""}
                      </span>
                      <span className="tabular-nums">
                        {entry.currency} {formatMinor(Math.round(Number(entry.amount) * 100))}
                      </span>
                    </li>
                  ))}
                  {trip.finance.entries.length ? null : <li className="text-muted-foreground">Sin líneas registradas.</li>}
                </ul>
                {trip.finance.billingMark ? (
                  <p className="mt-3 text-sm font-semibold text-foreground">
                    Facturado: {trip.finance.billingMark.currency} {formatMinor(trip.finance.billingMark.amountMinor)}
                    {trip.finance.billingMark.invoiceRef ? ` · ${trip.finance.billingMark.invoiceRef}` : ""}
                  </p>
                ) : null}
              </Card>
            ) : null}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
