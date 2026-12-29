import { Truck } from "lucide-react";

/** Quién lleva el servicio: nombre del conductor, código y placa de la unidad. Nada más sale hacia el cliente. */
export function PortalTripCrew({
  driver,
  vehicle,
  testId,
}: {
  driver: { name: string } | null;
  vehicle: { code: string; plate: string } | null;
  testId?: string;
}) {
  if (!driver && !vehicle) return null;
  return (
    <p className="mt-2 flex items-start gap-1.5 text-sm text-foreground" data-testid={testId}>
      <Truck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      <span className="min-w-0 break-words">
        {driver ? `Conductor: ${driver.name}` : "Conductor por confirmar"}
        {" · "}
        {vehicle ? `Unidad ${vehicle.code}, placa ${vehicle.plate}` : "Unidad por confirmar"}
      </span>
    </p>
  );
}
