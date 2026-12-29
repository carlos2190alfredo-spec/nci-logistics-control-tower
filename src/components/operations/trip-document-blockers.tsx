import { TriangleAlert } from "lucide-react";
import type { TripBlocker } from "@/lib/server/compliance-data";

/** Lo que frena la salida de un viaje (documentos, taller y carga peligrosa), debajo de su semáforo. */
export function TripDocumentBlockers({ tripId, blockers }: { tripId: string; blockers: TripBlocker[] }) {
  if (blockers.length === 0) return null;
  const blocked = blockers.some((row) => !row.exempt);
  return (
    <div
      className={`mt-3 rounded-lg border px-3 py-2 text-sm ${blocked ? "border-danger/30 bg-danger-soft" : "border-border bg-surface"}`}
      data-testid={`trip-blockers-${tripId}`}
    >
      <p className="flex items-center gap-1.5 font-semibold text-foreground">
        <TriangleAlert aria-hidden className="size-4 shrink-0" />
        {blocked ? "Frenan el despacho de este viaje" : "Cubierto por una excepción aprobada"}
      </p>
      <ul className="mt-1 grid gap-0.5">
        {blockers.map((row, index) => (
          // Dos documentos pueden llamarse igual: el texto solo no identifica la fila.
          <li className="break-words text-foreground" key={`${index}-${row.text}`}>
            {row.text}
            {row.exempt && blocked ? " (con excepción aprobada)" : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
