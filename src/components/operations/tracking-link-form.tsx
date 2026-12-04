"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button-styles";
import { idleActionResult } from "@/lib/server/action-result";
import { createTrackingLinkAction, type TrackingLinkResult } from "@/lib/server/tracking-actions";

/**
 * Crea un enlace de seguimiento para el cliente final (ADR-043). Tras crearlo muestra la URL UNA vez: el servidor
 * solo guarda el hash del token, así que no se puede volver a mostrar.
 */
export function TrackingLinkForm({ tenantSlug, tripId }: { tenantSlug: string; tripId: string }) {
  const action = createTrackingLinkAction.bind(null, tenantSlug);
  const [state, formAction, pending] = useActionState<TrackingLinkResult, FormData>(action, idleActionResult);
  const emailError = state.status === "error" ? state.fieldErrors?.recipientEmail : undefined;

  return (
    <form action={formAction} className="grid gap-2" data-testid="tracking-form">
      <input name="tripId" type="hidden" value={tripId} />
      <label className="grid gap-1 text-xs font-medium text-muted-foreground">
        Correo del cliente final (opcional: recibirá el enlace y los avisos)
        <input
          aria-describedby={emailError ? `tracking-email-error-${tripId}` : undefined}
          aria-invalid={emailError ? true : undefined}
          autoComplete="off"
          className="min-h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
          maxLength={254}
          name="recipientEmail"
          placeholder="cliente@empresa.com"
          type="email"
        />
      </label>
      {emailError ? (
        <p className="text-xs text-danger" id={`tracking-email-error-${tripId}`}>
          {emailError}
        </p>
      ) : null}
      <button className={buttonStyles({ size: "sm", variant: "secondary" })} disabled={pending} type="submit">
        {pending ? "Creando…" : "Crear enlace de seguimiento"}
      </button>
      {state.status === "error" && !emailError ? <Alert tone="danger">{state.message}</Alert> : null}
      {state.status === "success" ? (
        <Alert tone="success">
          <p>{state.message}</p>
          {state.url ? (
            <input
              aria-label="Enlace de seguimiento"
              className="mt-2 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-xs text-foreground"
              data-testid="tracking-url"
              onFocus={(event) => event.currentTarget.select()}
              readOnly
              value={state.url}
            />
          ) : null}
        </Alert>
      ) : null}
    </form>
  );
}
