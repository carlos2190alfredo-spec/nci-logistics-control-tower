import Link from "next/link";
import { User } from "lucide-react";
import type { TripStatus } from "@/generated/prisma";
import { StatusBadge } from "@/components/ui/badge";
import { DISPATCH_PHASES, type DispatchPhaseKey } from "@/lib/domain/dispatch-phase";
import { tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { formatDateShort } from "@/lib/utils";

type BoardTrip = {
  id: string;
  reference: string;
  status: TripStatus;
  origin: string;
  destination: string;
  scheduledAt: Date;
  customerAccount: { name: string };
};

const headTone = {
  warning: "border-t-warning",
  info: "border-t-primary",
  success: "border-t-success",
  danger: "border-t-danger",
} as const;

/**
 * Tablero de despacho en columnas (Fase 2, ADR-039): una columna por fase con tarjetas compactas.
 * Cada tarjeta enlaza a la lista filtrada por esa fase, anclada en la tarjeta operativa completa
 * (donde están las acciones), así que el tablero no duplica ninguna acción ni permiso.
 * Cada columna muestra el total real y como mucho una página de tarjetas (ADR-069).
 * Solo recibe datos que el servidor ya filtró por tenant.
 */
export function DispatchBoard({
  basePath,
  columns,
  search = "",
}: {
  basePath: string;
  columns: Record<DispatchPhaseKey, { total: number; trips: BoardTrip[] }>;
  search?: string;
}) {
  const query = search ? `&q=${encodeURIComponent(search)}` : "";
  return (
    <div aria-label="Tablero de despacho" className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="dispatch-board" role="region">
      {DISPATCH_PHASES.map((phase) => {
        const { total, trips } = columns[phase.key];
        const hidden = total - trips.length;
        return (
          <section className={`min-w-0 rounded-lg border border-border border-t-2 bg-surface-sunken p-2 ${headTone[phase.tone]}`} data-testid={`board-col-${phase.key}`} key={phase.key}>
            <header className="flex items-baseline justify-between gap-2 px-1 pb-2">
              <h3 className="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground" title={phase.hint}>
                {phase.label}
              </h3>
              <span className="text-sm font-bold tabular-nums text-foreground">{total}</span>
            </header>
            {trips.length === 0 ? (
              <p className="px-1 py-3 text-xs text-faint-foreground">Sin viajes</p>
            ) : (
              <ul className="grid grid-cols-1 gap-2">
                {trips.map((trip) => (
                  <li key={trip.id}>
                    <Link
                      className="block min-w-0 rounded-md border border-border bg-surface p-2 text-left shadow-xs transition-colors hover:bg-muted"
                      href={`${basePath}?fase=${phase.key}${query}#trip-${trip.id}`}
                      prefetch={false}
                    >
                      <span className="block truncate font-mono text-xs font-bold text-foreground">{trip.reference}</span>
                      <span className="mt-1 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                        <User aria-hidden className="size-3 shrink-0" />
                        <span className="truncate">{trip.customerAccount.name}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {trip.origin} → {trip.destination}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <StatusBadge label={tripStatusLabel[trip.status]} tone={tripStatusTone[trip.status]} />
                        <span className="text-[11px] text-faint-foreground">{formatDateShort(trip.scheduledAt)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {hidden > 0 ? (
              // La columna es la primera página de la lista de esa fase: el resto empieza en la página 2 (ADR-069).
              <Link
                className="mt-2 flex min-h-10 items-center justify-center rounded-md border border-dashed border-border px-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted"
                href={`${basePath}?fase=${phase.key}${query}&page=2`}
                prefetch={false}
              >
                Ver {hidden} más en la lista
              </Link>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
