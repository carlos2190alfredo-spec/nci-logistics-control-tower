"use client";

import { useState, useTransition } from "react";
import { Collapsible } from "@/components/ui";
import { ActionForm } from "@/components/ui/action-form";
import { buttonStyles } from "@/components/ui/button-styles";
import { idleActionResult } from "@/lib/server/action-result";
import { createDeviceCodeAction, removeDeviceCodeAction, type DeviceCodeResult } from "@/lib/server/live-location-actions";

/**
 * Envío con el teléfono bloqueado: la aplicación gratuita Traccar Client apuntando a esta plataforma (ADR-073).
 * El código se muestra una sola vez; en la base solo queda su huella.
 */
export function LiveLocationDevice({ tenantSlug, status }: { tenantSlug: string; status: string | null }) {
  const [result, setResult] = useState<DeviceCodeResult>(idleActionResult);
  const [pending, startTransition] = useTransition();
  const remove = removeDeviceCodeAction.bind(null, tenantSlug);

  function create() {
    startTransition(async () => {
      const next = await createDeviceCodeAction(tenantSlug, idleActionResult, new FormData());
      startTransition(() => setResult(next));
    });
  }

  return (
    <div data-testid="live-location-device">
      <Collapsible summary="Compartir con el teléfono bloqueado (Traccar Client)">
        <div className="grid gap-3 pt-1 text-sm">
          <p className="text-muted-foreground">
            Instale «Traccar Client» (gratis, Android o iPhone). En sus ajustes pegue la dirección y el identificador, ponga
            distancia 0 e intervalo 60 y apague «Stop detection». Enciéndala al empezar el viaje y apáguela al terminar.
            «Pausar» también vale para ella: no se guarda nada. El código se anula si usted cierra sesión o cambia su contraseña.
          </p>
          <p className="font-medium text-foreground">{status ?? "Aún no tiene un código."}</p>
          {result.code ? (
            <div className="grid gap-2" data-testid="device-code">
              <label className="grid gap-1 text-xs font-semibold text-foreground">
                Dirección del servidor
                <input className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 font-mono text-xs" readOnly value={result.url} />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-foreground">
                Identificador del dispositivo
                <input className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 font-mono text-xs" readOnly value={result.code} />
              </label>
            </div>
          ) : null}
          {result.status !== "idle" ? (
            <p className="text-xs font-semibold text-foreground" role="status">
              {result.message}
            </p>
          ) : null}
          <button className={buttonStyles({ size: "md", variant: "secondary", className: "min-h-12 w-full" })} disabled={pending} onClick={create} type="button">
            {status ? "Crear un código nuevo (anula el anterior)" : "Crear código"}
          </button>
          {status ? (
            <ActionForm action={remove} className="grid gap-2">
              <button className={buttonStyles({ size: "md", variant: "secondary", className: "min-h-12 w-full" })} type="submit">
                Anular el código
              </button>
            </ActionForm>
          ) : null}
        </div>
      </Collapsible>
    </div>
  );
}
