import { Alert } from "@/components/ui/alert";

/** Lo primero que ve el conductor cuando operaciones rechaza una evidencia: qué viaje, por qué y un salto a él. */
export function RejectedEvidenceNotice({ trips }: { trips: { id: string; reference: string; reason: string | null }[] }) {
  if (trips.length === 0) return null;
  return (
    <Alert tone="danger" title={trips.length === 1 ? "Le rechazaron una evidencia" : "Le rechazaron evidencias"}>
      <ul className="grid gap-1">
        {trips.map((trip) => (
          <li className="break-words" key={trip.id}>
            <a className="font-semibold underline underline-offset-2" href={`#viaje-${trip.id}`}>
              {trip.reference}
            </a>
            : capture la evidencia de nuevo.{trip.reason ? ` Motivo: ${trip.reason}` : ""}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
