import { Container, TriangleAlert } from "lucide-react";
import { Alert, DefinitionList } from "@/components/ui";
import type { DriverContainer } from "@/lib/domain/driver-cargo";
import type { TripCargo } from "@/lib/server/trip-cargo";
import { hazmatClassLabel } from "@/lib/ui/hazmat";

const MISSING = "No registrado";

/** Contenedor, sello, booking y datos de la carga peligrosa en la tarjeta del conductor. */
export function DriverCargoInfo({
  containers,
  hazmat,
  departureBlocked,
  testId,
}: {
  containers: DriverContainer[];
  hazmat: TripCargo["hazmat"];
  /** La salida del viaje está frenada por su carga peligrosa. */
  departureBlocked: boolean;
  testId: string;
}) {
  if (!containers.length && !hazmat.length) return null;
  const unapproved = hazmat.some((order) => !order.approvedAt);
  return (
    <div className="mt-3 grid gap-3" data-testid={testId}>
      {containers.length ? (
        <section aria-label="Contenedor" className="grid gap-2 rounded-xl border border-border bg-surface p-3.5">
          <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
            <Container aria-hidden className="size-4 text-primary" />
            Contenedor
          </p>
          {containers.map((container, index) => (
            <DefinitionList
              key={index}
              items={[
                { term: "Número", description: <span className="font-mono text-base font-bold">{container.number ?? MISSING}</span> },
                { term: "Sello", description: <span className="font-mono text-base font-bold">{container.seal ?? MISSING}</span> },
                { term: "Booking", description: <span className="font-mono">{container.booking ?? MISSING}</span> },
              ]}
            />
          ))}
        </section>
      ) : null}

      {hazmat.length ? (
        <section aria-label="Carga peligrosa" className="grid gap-3 rounded-xl border-2 border-warning/40 bg-warning-soft p-3.5">
          <p className="flex items-center gap-1.5 text-base font-bold text-foreground">
            <TriangleAlert aria-hidden className="size-5" />
            Carga peligrosa
          </p>
          {departureBlocked ? (
            <Alert tone="danger" title="Todavía no puede salir">
              {unapproved
                ? "La orden de carga peligrosa no está aprobada. Avise a operaciones."
                : "La unidad o el conductor no son los aprobados para esta carga. Avise a operaciones."}
            </Alert>
          ) : null}
          {hazmat.map((order) => (
            <div className="grid gap-1.5" key={order.id}>
              <p className="break-words font-semibold text-foreground">
                {order.productName} <span className="font-mono text-sm font-normal text-muted-foreground">{order.reference}</span>
              </p>
              <DefinitionList
                items={[
                  { term: "Número ONU", description: <span className="font-mono text-base font-bold">{order.unNumber ?? MISSING}</span> },
                  { term: "Clase", description: hazmatClassLabel[order.hazardClass] },
                  {
                    term: "Contactos de emergencia",
                    description: <span className="whitespace-pre-line break-words font-semibold">{order.emergencyContacts ?? MISSING}</span>,
                  },
                  { term: "Ruta autorizada", description: <span className="whitespace-pre-line break-words">{order.authorizedRoute ?? MISSING}</span> },
                  { term: "Horario autorizado", description: order.authorizedSchedule ?? MISSING },
                ]}
              />
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
