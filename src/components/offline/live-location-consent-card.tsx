"use client";

import { LocateFixed } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { LIVE_LOCATION_CONSENT_PARAGRAPHS, LIVE_LOCATION_CONSENT_TITLE } from "@/lib/domain/live-location";
import { acceptLiveConsentAction, revokeLiveConsentAction } from "@/lib/server/live-location-actions";

/**
 * Consentimiento de la ubicación en vivo (ADR-073). Voluntario: sin aceptar, el conductor trabaja igual.
 * `withdrawable` = hay un consentimiento guardado aunque el módulo ya esté apagado o el texto haya cambiado:
 * retirarlo tiene que seguir siendo posible.
 */
export function LiveLocationConsentCard({
  tenantSlug,
  accepted,
  withdrawable,
  available,
}: {
  tenantSlug: string;
  accepted: boolean;
  withdrawable: boolean;
  available: boolean;
}) {
  const accept = acceptLiveConsentAction.bind(null, tenantSlug);
  const revoke = revokeLiveConsentAction.bind(null, tenantSlug);
  return (
    <Card data-testid="live-location-consent">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <LocateFixed className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{LIVE_LOCATION_CONSENT_TITLE}</h2>
          <p className="mt-1 text-xs font-medium text-muted-foreground">
            {accepted
              ? "Usted aceptó compartir su ubicación durante un viaje en curso."
              : available
                ? "Usted no ha aceptado. Es voluntario."
                : "Su empresa no tiene activada esta función. Puede retirar lo que aceptó antes."}
          </p>
        </div>
      </div>
      <details className="mt-3 text-sm text-muted-foreground" open={!accepted && available}>
        <summary className="cursor-pointer py-2.5 font-semibold text-foreground">Qué se comparte y con quién</summary>
        <div className="mt-2 grid gap-2">
          {LIVE_LOCATION_CONSENT_PARAGRAPHS.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </details>
      <div className="mt-4 grid gap-2">
        {available && !accepted ? (
          <ActionForm action={accept} className="grid gap-2">
            <button className={buttonStyles({ size: "md", className: "min-h-12 w-full" })} type="submit">
              Acepto compartir mi ubicación
            </button>
          </ActionForm>
        ) : null}
        {withdrawable ? (
          <ActionForm action={revoke} className="grid gap-2">
            <button className={buttonStyles({ size: "md", variant: "secondary", className: "min-h-12 w-full" })} type="submit">
              Retirar mi consentimiento
            </button>
          </ActionForm>
        ) : null}
      </div>
    </Card>
  );
}
