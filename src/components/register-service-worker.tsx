"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";

export function RegisterServiceWorker() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallBanner, setShowInstallBanner] = useState(false);
  const newDeployment = useNewDeployment();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker.register("/sw.js").then((registration) => {
      if (registration.waiting) {
        setWaitingWorker(registration.waiting);
        setUpdateAvailable(true);
      }

      registration.addEventListener("updatefound", () => {
        const newWorker = registration.installing;
        if (!newWorker) return;
        newWorker.addEventListener("statechange", () => {
          if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
            setWaitingWorker(newWorker);
            setUpdateAvailable(true);
          }
        });
      });
    }).catch(() => undefined);

    // Only reload on controller change during updates (not first install).
    const hadController = !!navigator.serviceWorker.controller;
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
      const dismissed = sessionStorage.getItem("pwa-install-dismissed");
      if (!dismissed) setShowInstallBanner(true);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const applyUpdate = useCallback(() => {
    // Sin un service worker en espera, la versión nueva se toma recargando: lo decide la persona.
    if (!waitingWorker) {
      window.location.reload();
      return;
    }
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
    setUpdateAvailable(false);
  }, [waitingWorker]);

  const handleInstall = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setShowInstallBanner(false);
    setInstallPrompt(null);
  }, [installPrompt]);

  const dismissInstall = useCallback(() => {
    setShowInstallBanner(false);
    sessionStorage.setItem("pwa-install-dismissed", "1");
  }, []);

  return (
    <>
      {(updateAvailable || newDeployment) && (
        <div className="floating-notice fixed inset-x-0 bottom-0 z-50 p-3 sm:bottom-4 sm:left-auto sm:right-4 sm:max-w-sm">
          <div className="flex items-center gap-3 rounded-xl bg-primary px-4 py-3 text-white shadow-lg">
            <RefreshCw aria-hidden className="size-5 shrink-0" />
            <p className="flex-1 text-sm font-semibold">Nueva versión disponible</p>
            <button
              className="inline-flex min-h-11 items-center rounded-lg bg-white/20 px-3 text-xs font-bold transition-colors hover:bg-white/30"
              onClick={applyUpdate}
              type="button"
            >
              Actualizar
            </button>
          </div>
        </div>
      )}

      {showInstallBanner && !updateAvailable && !newDeployment && (
        <div className="floating-notice fixed inset-x-0 bottom-0 z-50 p-3 sm:bottom-4 sm:left-auto sm:right-4 sm:max-w-sm">
          <div className="flex items-center gap-3 rounded-xl bg-surface px-4 py-3 shadow-lg ring-1 ring-border">
            <Download aria-hidden className="size-5 shrink-0 text-primary" />
            <p className="flex-1 text-sm font-semibold text-foreground">Instalar aplicación</p>
            <button
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-3 text-xs font-bold text-white transition-colors hover:bg-primary/90"
              onClick={handleInstall}
              type="button"
            >
              Instalar
            </button>
            <button
              aria-label="Cerrar"
              className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground"
              onClick={dismissInstall}
              type="button"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

const VERSION_CHECK_MS = 5 * 60 * 1000;

async function fetchVersion(): Promise<string | null> {
  try {
    const response = await fetch("/api/version", { cache: "no-store" });
    if (!response.ok) return null;
    return ((await response.json()) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

/**
 * ¿Se desplegó otra versión desde que se abrió esta pantalla? (ADR-066, UI-06). Se comprueba al volver a la app, al
 * recuperar la señal y cada cinco minutos. Solo avisa: nunca recarga sola, para no borrar lo que se está escribiendo.
 */
function useNewDeployment() {
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    let loaded: string | null = null;
    let active = true;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const current = await fetchVersion();
      if (!active || !current) return;
      if (loaded === null) loaded = current;
      else if (loaded !== current) setChanged(true);
    };
    const onEvent = () => void check();
    onEvent();
    window.addEventListener("online", onEvent);
    document.addEventListener("visibilitychange", onEvent);
    const interval = window.setInterval(onEvent, VERSION_CHECK_MS);
    return () => {
      active = false;
      window.removeEventListener("online", onEvent);
      document.removeEventListener("visibilitychange", onEvent);
      window.clearInterval(interval);
    };
  }, []);

  return changed;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}
