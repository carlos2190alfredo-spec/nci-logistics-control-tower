"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useOfflineContext } from "@/components/offline/offline-provider";
import { buttonStyles } from "@/components/ui/button-styles";
import { tripStatusLabel } from "@/lib/ui/status";
import type { TenantRole, TripStatus } from "@/generated/prisma";
import { nextStatuses } from "@/lib/domain/state-machine";
import { DRIVER_ALLOWED_TRANSITIONS } from "@/lib/offline/protocol";
import { effectiveNextStatus } from "@/lib/offline/effective-next-status";
import { isUnsentTransition, projectTripStatus } from "@/lib/offline/queue-order";

const QUEUED_FEEDBACK = "Acción registrada. Se sincronizará cuando vuelva la conexión.";

/**
 * Selector + botón de avance que:
 * - Encola en IndexedDB (funciona offline).
 * - Sincroniza inmediatamente si hay red.
 * - Si el sync confirma la transición, refresca datos del servidor para
 *   que el conductor vea la siguiente acción disponible.
 */
/**
 * Una sola lectura de posición, solo si el conductor ya consintió (ADR-044). Nunca bloquea ni falla la acción:
 * sin permiso del navegador, sin señal o tras 6 s, devuelve `undefined` y la acción sigue sin posición.
 */
function readPositionOnce(): Promise<{ latitude: number; longitude: number; accuracyM?: number; capturedAt: string } | undefined> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), 7000);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        clearTimeout(timer);
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          ...(Number.isFinite(position.coords.accuracy) ? { accuracyM: position.coords.accuracy } : {}),
          capturedAt: new Date(position.timestamp).toISOString(),
        });
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 30_000 },
    );
  });
}

export function OfflineTransitionButton({
  tripId,
  tripReference,
  currentStatus,
  renderedAt,
  role,
  capturePosition = false,
}: {
  tripId: string;
  tripReference: string;
  /** Estado que conoce el servidor; las opciones salen de este más los pasos sin enviar (ADR-066). */
  currentStatus: TripStatus;
  /** Cuándo leyó el servidor `currentStatus`: lo confirmado después todavía no está en pantalla. */
  renderedAt: string;
  role: TenantRole;
  /** El conductor aceptó registrar su posición al cambiar de estado (el servidor lo vuelve a comprobar). */
  capturePosition?: boolean;
}) {
  const router = useRouter();
  const { enqueue, sync, records } = useOfflineContext();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const projected = projectTripStatus(currentStatus, tripId, records, role, renderedAt);
  const filtered = nextStatuses(projected, role).filter((status) => (DRIVER_ALLOWED_TRANSITIONS as readonly string[]).includes(status));
  const [selectedStatus, setSelectedStatus] = useState<TripStatus | "">(filtered[0] ?? "");
  // COD-01: el valor enviado sale SIEMPRE de las opciones vigentes, no del estado guardado en el primer render.
  const nextStatus = effectiveNextStatus(selectedStatus, filtered);

  // El aviso de «guardado sin conexión» se retira cuando el envío en segundo plano ya se hizo.
  const stillUnsent = records.some((record) => isUnsentTransition(record, tripId));
  const shownFeedback = feedback === QUEUED_FEEDBACK && !stillUnsent ? null : feedback;

  if (filtered.length === 0) return null;

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!nextStatus || busy) return;
        setBusy(true);
        void (async () => {
            try {
              const position = capturePosition ? await readPositionOnce() : undefined;
              await enqueue(
                {
                  actionType: "trip.transition",
                  tripId,
                  nextStatus: nextStatus as TripStatus,
                  note: "Acción registrada por conductor.",
                  ...(position ? { position } : {}),
                },
                { tripReference },
              );
              const outcome = await sync();
              if (outcome.synced > 0) {
                setFeedback(`Acción confirmada por el servidor: «${tripStatusLabel[nextStatus as TripStatus]}».`);
                router.refresh();
              } else if (outcome.unauthenticated) {
                setFeedback("Su sesión caducó. Inicie sesión para continuar.");
              } else if (!navigator.onLine || outcome.retryable > 0) {
                setFeedback(QUEUED_FEEDBACK);
              } else if (outcome.conflicts > 0 || outcome.rejected > 0) {
                setFeedback("La acción fue rechazada. Revise la cola de acciones.");
                router.refresh();
              } else {
                setFeedback("Acción registrada.");
              }
            } catch {
              setFeedback("No se pudo guardar la acción. Reintente.");
            } finally {
              setBusy(false);
            }
          })();
      }}
    >
      <label className="grid gap-1.5 text-sm font-medium text-foreground">
        Siguiente acción
        <select
          className="min-h-14 w-full rounded-lg border border-border bg-surface px-3 text-base font-semibold text-foreground shadow-xs transition-colors hover:border-border-strong focus:border-primary"
          name="nextStatus"
          value={nextStatus}
          onChange={(event) => setSelectedStatus(event.target.value as TripStatus)}
        >
          {filtered.map((status) => (
            <option key={status} value={status}>
              {tripStatusLabel[status]}
            </option>
          ))}
        </select>
      </label>
      <button className={buttonStyles({ variant: "secondary", size: "lg" })} disabled={busy} type="submit">
        {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
        Confirmar acción
      </button>
      {shownFeedback ? (
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {shownFeedback}
        </p>
      ) : null}
    </form>
  );
}
