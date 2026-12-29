import { summarizeCargo } from "@/lib/domain/cargo-summary";

/** Los datos de la carga que el cliente entregó: contenedor y booking. */
export function PortalCargoLine({ cargoDetails }: { cargoDetails: unknown }) {
  const cargo = summarizeCargo(cargoDetails);
  if (!cargo?.container && !cargo?.booking) return null;
  return (
    <p className="mt-1 break-words text-sm text-muted-foreground">
      {[cargo.container && `Contenedor ${cargo.container}`, cargo.booking && `Booking ${cargo.booking}`].filter(Boolean).join(" · ")}
    </p>
  );
}
