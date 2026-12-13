import { Link2 } from "lucide-react";
import { Collapsible, ConfirmSubmit } from "@/components/ui";
import { ActionForm } from "@/components/ui/action-form";
import { TrackingLinkForm } from "@/components/operations/tracking-link-form";
import type { TripTrackingLinkRow } from "@/lib/server/tracking-data";
import { revokeTrackingLinkAction } from "@/lib/server/tracking-actions";
import { formatDateShort } from "@/lib/utils";

/** Panel de seguimiento de un viaje (ADR-043): crea enlaces y revoca los vigentes. Solo se pinta con el módulo encendido. */
export function TrackingPanel({
  tenantSlug,
  tripId,
  links,
}: {
  tenantSlug: string;
  tripId: string;
  links: TripTrackingLinkRow[];
}) {
  const revoke = revokeTrackingLinkAction.bind(null, tenantSlug);
  return (
    <Collapsible icon={<Link2 />} summary={`Seguimiento para el cliente final${links.length ? ` (${links.length})` : ""}`}>
      <div className="grid gap-3 p-3.5 pt-1">
        {links.length ? (
          <ul className="grid gap-2" data-testid="tracking-links">
            {links.map((link) => (
              <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-2.5 text-xs" key={link.id}>
                <span className="min-w-0 text-muted-foreground">
                  {link.recipientEmail ?? "Sin correo"} · vence {formatDateShort(link.expiresAt)} ·{" "}
                  {link.lastViewedAt ? `visto ${formatDateShort(link.lastViewedAt)}` : "sin abrir"}
                </span>
                <ActionForm action={revoke} className="shrink-0">
                  <input name="linkId" type="hidden" value={link.id} />
                  <ConfirmSubmit
                    confirmLabel="Sí, revocar"
                    label="Revocar"
                    message="¿Revocar el enlace? Quien lo tenga dejará de ver el seguimiento; no se puede recuperar."
                    size="sm"
                  />
                </ActionForm>
              </li>
            ))}
          </ul>
        ) : null}
        <TrackingLinkForm tenantSlug={tenantSlug} tripId={tripId} />
        <p className="text-[11px] text-muted-foreground">
          El cliente ve solo el estado, la ruta y la hora estimada, sin conductor ni placa. El enlace vence a los 30 días y puede revocarse en cualquier momento.
        </p>
      </div>
    </Collapsible>
  );
}
