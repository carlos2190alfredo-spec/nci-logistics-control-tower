import Link from "next/link";
import { StatusBadge } from "@/components/ui/badge";
import type { TripCargo } from "@/lib/server/trip-cargo";
import { containerStatusLabel, containerStatusTone } from "@/lib/ui/containers";
import { hazmatClassLabel } from "@/lib/ui/hazmat";
import { formatDate } from "@/lib/utils";

/** Plazos de los contenedores del viaje y la carga peligrosa enlazada a él. */
export function TripLinkedCargo({
  cargo,
  tenantSlug,
  tripId,
  showContainers,
  showHazmat,
  linkHazmat,
  now = new Date(),
}: {
  cargo: TripCargo | undefined;
  tenantSlug: string;
  tripId: string;
  showContainers: boolean;
  showHazmat: boolean;
  /** La pantalla de la orden solo existe con el módulo encendido. */
  linkHazmat: boolean;
  now?: Date;
}) {
  const containers = showContainers ? (cargo?.containers ?? []) : [];
  const hazmat = showHazmat ? (cargo?.hazmat ?? []) : [];
  if (!containers.length && !hazmat.length) return null;
  return (
    <div className="mt-3 grid gap-2" data-testid={`trip-linked-cargo-${tripId}`}>
      {containers.map((container) => {
        // Cada plazo deja de vencer cuando lo que había que hacer ya se hizo.
        const deadlines = [
          { label: "Disponible", at: container.availableAt, late: false },
          { label: "Cita", at: container.appointmentAt, late: false },
          { label: "Retirar antes de", at: container.pickupDeadline, late: !container.gateOutAt },
          { label: "Devolver vacío antes de", at: container.returnDeadline, late: !container.emptyReturnedAt },
        ].flatMap((row) => (row.at ? [{ label: row.label, at: row.at, overdue: row.late && row.at < now }] : []));
        return (
          <div className="rounded-lg border border-border bg-surface px-3 py-2 text-sm" key={container.id}>
            <p className="flex flex-wrap items-center gap-2">
              <Link className="inline-flex min-h-8 items-center font-semibold text-primary underline" href={`/t/${tenantSlug}/containers/${container.id}`}>
                Contenedor {container.containerNumber ?? container.reference}
              </Link>
              <StatusBadge label={containerStatusLabel[container.status]} tone={containerStatusTone[container.status]} />
            </p>
            {deadlines.length ? (
              <ul className="mt-1 grid gap-0.5">
                {deadlines.map((row) => (
                  <li className={row.overdue ? "font-semibold text-danger-strong" : "text-muted-foreground"} key={row.label}>
                    {row.label}: <span className="tabular-nums">{formatDate(row.at)}</span>
                    {row.overdue ? " · vencido" : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-muted-foreground">Sin plazos registrados.</p>
            )}
          </div>
        );
      })}
      {hazmat.map((order) => {
        const title = `Carga peligrosa ${order.reference}`;
        return (
          <div className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm" key={order.id}>
            <p className="flex flex-wrap items-center gap-2">
              {linkHazmat ? (
                <Link className="inline-flex min-h-8 items-center font-semibold underline" href={`/t/${tenantSlug}/hazmat/${order.id}`}>
                  {title}
                </Link>
              ) : (
                <span className="font-semibold">{title}</span>
              )}
              <StatusBadge label={order.approvedAt ? "Aprobada" : "Sin aprobar"} tone={order.approvedAt ? "success" : "danger"} />
            </p>
            <p className="mt-0.5 break-words text-foreground">
              {[order.productName, order.unNumber, hazmatClassLabel[order.hazardClass]].filter(Boolean).join(" · ")}
            </p>
          </div>
        );
      })}
    </div>
  );
}
