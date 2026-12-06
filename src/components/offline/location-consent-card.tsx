"use client";

import { MapPinned } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { LOCATION_CONSENT_PARAGRAPHS, LOCATION_CONSENT_TITLE } from "@/lib/domain/driver-position";
import { acceptLocationConsentAction, revokeLocationConsentAction } from "@/lib/server/driver-position-actions";

/**
 * Consentimiento de la posición al cambiar de estado (ADR-044). Es voluntario: sin aceptar, el conductor trabaja
 * igual. El texto es un borrador pendiente de revisión legal (ver ADR-044).
 */
export function LocationConsentCard({ tenantSlug, accepted }: { tenantSlug: string; accepted: boolean }) {
  const accept = acceptLocationConsentAction.bind(null, tenantSlug);
  const revoke = revokeLocationConsentAction.bind(null, tenantSlug);
  return (
    <Card data-testid="location-consent">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <MapPinned className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{LOCATION_CONSENT_TITLE}</h2>
          <p className="mt-1 text-xs font-medium text-muted-foreground">
            {accepted ? "Usted aceptó registrar su posición al cambiar de estado." : "Usted no ha aceptado. Es voluntario."}
          </p>
        </div>
      </div>
      <details className="mt-3 text-sm text-muted-foreground" open={!accepted}>
        <summary className="cursor-pointer py-2.5 font-semibold text-foreground">Qué se guarda y por qué</summary>
        <div className="mt-2 grid gap-2">
          {LOCATION_CONSENT_PARAGRAPHS.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </details>
      <ActionForm action={accepted ? revoke : accept} className="mt-4 grid gap-2">
        <button
          className={buttonStyles({ size: "md", variant: accepted ? "secondary" : "primary", className: "min-h-12 w-full" })}
          type="submit"
        >
          {accepted ? "Retirar mi consentimiento" : "Acepto que se registre mi posición"}
        </button>
      </ActionForm>
    </Card>
  );
}
