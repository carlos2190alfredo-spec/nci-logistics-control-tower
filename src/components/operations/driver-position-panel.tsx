import { MapPin } from "lucide-react";
import { Collapsible } from "@/components/ui";
import type { TripPositionRow } from "@/lib/server/driver-position-data";
import { tripStatusLabel } from "@/lib/ui/status";
import { formatDateShort } from "@/lib/utils";

/**
 * Posiciones guardadas al cambiar de estado (ADR-044), solo para el mando operativo. Se muestran las últimas
 * lecturas con estado, hora y precisión; nunca un mapa continuo ni nada de esto llega al cliente.
 */
export function DriverPositionPanel({ positions }: { positions: TripPositionRow[] }) {
  return (
    <Collapsible icon={<MapPin />} summary={`Posición del conductor al cambiar de estado (${positions.length})`}>
      <div className="grid gap-2 p-3.5 pt-1">
        {positions.length ? (
          <ul className="grid gap-1.5" data-testid="driver-positions">
            {positions.map((position) => (
              <li className="flex flex-wrap items-baseline justify-between gap-2 text-xs" key={position.id}>
                <span className="font-medium text-foreground">{tripStatusLabel[position.toStatus]}</span>
                <span className="font-mono text-muted-foreground">
                  {position.latitude.toFixed(5)}, {position.longitude.toFixed(5)}
                  {position.accuracyM !== null ? ` (±${position.accuracyM} m)` : ""}
                </span>
                <time className="text-muted-foreground" dateTime={position.capturedAt.toISOString()}>
                  {formatDateShort(position.capturedAt)}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Aún no hay posiciones: el conductor debe haber aceptado y cambiado el viaje de estado.</p>
        )}
        <p className="text-[11px] text-muted-foreground">
          Lectura puntual con consentimiento del conductor; se borra a los 90 días. No es seguimiento continuo y el cliente no la ve.
        </p>
      </div>
    </Collapsible>
  );
}
