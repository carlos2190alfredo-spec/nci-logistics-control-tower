"use client";

import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { LogOut } from "lucide-react";
import { countUnsentDeliveries } from "@/lib/offline/delivery-store";
import { countOutstandingActions, purgeDeviceData } from "@/lib/offline/device-data";
import { countUnsentPhotos } from "@/lib/offline/photo-store";
import { logoutAction } from "@/lib/server/actions";

type Unsent = { actions: number; photos: number; deliveries: number };

/** Solo lo que de verdad falta: «2 foto(s) y 1 entrega(s) con su firma», sin ceros. */
function describeUnsent({ actions, photos, deliveries }: Unsent) {
  const parts = [
    actions ? `${actions} acción(es)` : "",
    photos ? `${photos} foto(s)` : "",
    deliveries ? `${deliveries} entrega(s) con su firma` : "",
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts[0];
}

/**
 * «Salir» que no deja rastro en el teléfono (ADR-066, SEG-09): antes de cerrar la sesión borra las colas y las
 * fotos y entregas de esta persona. Si hay algo sin enviar pregunta primero. Sin JavaScript sigue siendo un formulario normal.
 */
export function DeviceLogout({
  ownerPrefix,
  buttonClassName,
  onSync,
}: {
  ownerPrefix: string;
  buttonClassName: string;
  onSync?: () => Promise<unknown>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const cleared = useRef(false);
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  const [busy, setBusy] = useState(false);

  async function readUnsent(): Promise<Unsent> {
    return {
      actions: await countOutstandingActions(ownerPrefix),
      photos: await countUnsentPhotos(ownerPrefix),
      deliveries: await countUnsentDeliveries(ownerPrefix).catch(() => 0),
    };
  }

  async function finish() {
    try {
      await purgeDeviceData(ownerPrefix);
    } catch {
      // Un almacenamiento averiado no puede dejar a nadie sin poder salir.
    }
    cleared.current = true;
    formRef.current?.requestSubmit();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (cleared.current) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    void (async () => {
      try {
        const found = await readUnsent().catch(() => ({ actions: 0, photos: 0, deliveries: 0 }));
        if (found.actions + found.photos + found.deliveries > 0) setUnsent(found);
        else await finish();
      } finally {
        setBusy(false);
      }
    })();
  }

  function syncNow() {
    if (!onSync) return;
    setBusy(true);
    void (async () => {
      try {
        await onSync();
        const found = await readUnsent();
        setUnsent(found.actions + found.photos + found.deliveries > 0 ? found : null);
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <>
      <form action={logoutAction} onSubmit={handleSubmit} ref={formRef}>
        <button className={buttonClassName} type="submit">
          <LogOut aria-hidden className="size-4" />
          Salir
        </button>
      </form>

      {/* En `body`: la cabecera tiene desenfoque y encerraría el fondo del aviso dentro de su ancho. */}
      {unsent
        ? createPortal(
            <div aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-nav/60 px-4 backdrop-blur-sm" role="dialog">
              <div className="max-w-md rounded-xl border border-border bg-surface p-5 text-left shadow-lg">
                <h3 className="text-base font-bold text-foreground">Hay datos sin sincronizar</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  En este dispositivo queda sin enviar: <span className="font-semibold tabular-nums">{describeUnsent(unsent)}</span>. Si
                  cierra sesión ahora, se perderá.
                </p>
                <div className="mt-4 grid gap-2 sm:flex sm:justify-end">
                  <button
                    className="min-h-10 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground hover:bg-muted"
                    disabled={busy}
                    onClick={() => setUnsent(null)}
                    type="button"
                  >
                    Cancelar
                  </button>
                  {onSync ? (
                    <button
                      className="min-h-10 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
                      disabled={busy}
                      onClick={syncNow}
                      type="button"
                    >
                      Sincronizar ahora
                    </button>
                  ) : null}
                  <button
                    className="min-h-10 rounded-lg bg-danger px-3 text-sm font-semibold text-white hover:bg-danger-hover"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void finish();
                    }}
                    type="button"
                  >
                    Salir descartando
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
