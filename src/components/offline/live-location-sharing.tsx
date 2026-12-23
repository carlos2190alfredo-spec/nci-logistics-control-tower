"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Card } from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { LIVE_LOCATION_SEND_INTERVAL_MS, shouldSendPoint } from "@/lib/domain/live-location";
import { idleActionResult } from "@/lib/server/action-result";
import { pauseLiveSharingAction, resumeLiveSharingAction } from "@/lib/server/live-location-actions";

type Status = "waiting" | "sent" | "denied" | "offline" | "signed-out";

const STATUS_TEXT: Record<Status, string> = {
  waiting: "Buscando su ubicación…",
  sent: "Compartiendo con operaciones.",
  denied: "El teléfono no permite leer la ubicación. Revise el permiso del navegador.",
  offline: "Sin señal: se volverá a intentar. Lo que no se envió no se guarda.",
  "signed-out": "Su sesión venció: inicie sesión de nuevo para compartir.",
};

/** Motivos por los que lo que ve la pantalla quedó atrás del servidor: se vuelve a pedir su estado. */
const STALE_REASONS = new Set(["UNAVAILABLE", "NOT_DRIVER", "NO_CONSENT", "PAUSED", "NO_ACTIVE_TRIP"]);

/**
 * Envío desde la pantalla del conductor (ADR-069): solo mientras está abierta y visible, con un viaje en curso.
 * El navegador no deja leer la ubicación con la pantalla bloqueada o desde otra aplicación; para eso está
 * Traccar Client. Se pide mantener la pantalla encendida mientras comparte.
 */
export function LiveLocationSharing({
  tenantSlug,
  hasActiveTrip,
  paused: savedPaused,
}: {
  tenantSlug: string;
  hasActiveTrip: boolean;
  paused: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("waiting");
  // Lo que el conductor acaba de pulsar manda hasta que el servidor conteste.
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const paused = wanted ?? savedPaused;
  const sharing = !paused && hasActiveTrip;

  useEffect(() => {
    if (!sharing) return;
    if (!("geolocation" in navigator)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatus("denied");
      return;
    }
    let stopped = false;
    let sending = false;
    let last: { latitude: number; longitude: number; atMs: number } | null = null;

    const send = async (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy } = position.coords;
      const next = { latitude, longitude, atMs: Date.now() };
      if (stopped || sending || !shouldSendPoint(last, next)) return;
      sending = true;
      try {
        const response = await fetch(`/api/t/${tenantSlug}/driver/live-location`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            latitude,
            longitude,
            ...(Number.isFinite(accuracy) ? { accuracyM: accuracy } : {}),
            capturedAt: new Date(position.timestamp).toISOString(),
          }),
        });
        if (stopped) return;
        if (response.status === 401) return setStatus("signed-out");
        if (response.status === 403) router.refresh();
        if (!response.ok) return setStatus("offline");
        const outcome = (await response.json()) as { stored: boolean; reason?: string };
        last = next;
        setStatus(outcome.stored || outcome.reason === "TOO_SOON" ? "sent" : "waiting");
        // Retirado en otro equipo, viaje terminado desde operaciones o módulo apagado: la pantalla se pone al día.
        if (outcome.reason && STALE_REASONS.has(outcome.reason)) router.refresh();
      } catch {
        if (!stopped) setStatus("offline");
      } finally {
        sending = false;
      }
    };
    const fail = (error: GeolocationPositionError) => {
      if (!stopped && error.code === error.PERMISSION_DENIED) setStatus("denied");
    };
    const options: PositionOptions = { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 };
    const watch = navigator.geolocation.watchPosition(send, fail, options);
    // Parado, `watchPosition` no avisa: se pide una lectura por intervalo para que la hora siga siendo reciente.
    const timer = setInterval(() => navigator.geolocation.getCurrentPosition(send, fail, options), LIVE_LOCATION_SEND_INTERVAL_MS);

    let lock: WakeLockSentinel | null = null;
    const keepAwake = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (stopped) void lock.release();
      } catch {
        // Sin permiso o con batería baja: se sigue compartiendo mientras la pantalla esté encendida.
      }
    };
    void keepAwake();
    document.addEventListener("visibilitychange", keepAwake);

    return () => {
      stopped = true;
      navigator.geolocation.clearWatch(watch);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", keepAwake);
      void lock?.release().catch(() => undefined);
    };
  }, [sharing, tenantSlug, router]);

  function toggle() {
    const next = !paused;
    setWanted(next);
    setStatus("waiting");
    setError(null);
    startTransition(async () => {
      try {
        const save = next ? pauseLiveSharingAction : resumeLiveSharingAction;
        await save(tenantSlug, idleActionResult, new FormData());
        startTransition(() => setWanted(null));
      } catch {
        setError(
          next
            ? "No se pudo guardar la pausa. Esta pantalla ya no envía; si usa Traccar Client, apáguela."
            : "No se pudo reanudar. Intente de nuevo.",
        );
        if (!next) setWanted(true);
      }
    });
  }

  return (
    <Card data-testid="live-location-sharing">
      <h2 className="text-base font-semibold text-foreground">Ubicación en vivo</h2>
      <p aria-live="polite" className="mt-1 text-sm font-medium text-foreground">
        {!hasActiveTrip
          ? "No hay un viaje en curso: no se envía nada."
          : paused
            ? "En pausa: no se envía nada."
            : STATUS_TEXT[status]}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Desde esta pantalla solo se envía mientras está abierta; la pantalla se mantiene encendida mientras comparte.
      </p>
      {error ? (
        <p className="mt-2 text-xs font-semibold text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <button
        className={buttonStyles({ size: "md", variant: "secondary", className: "mt-3 min-h-12 w-full" })}
        disabled={pending}
        onClick={toggle}
        type="button"
      >
        {paused ? "Volver a compartir" : "Pausar"}
      </button>
    </Card>
  );
}
