"use client";

import { useEffect } from "react";
import { clearDriverView, saveDriverView, type DriverViewInput } from "@/lib/offline/driver-view";

/** Guarda la copia sin señal con lo que acaba de leer el servidor; `null` (no es el conductor) la borra. */
export function DriverViewSnapshot({ view }: { view: DriverViewInput | null }) {
  useEffect(() => {
    if (view) saveDriverView(view);
    else clearDriverView();
  }, [view]);
  return null;
}

/** En las pantallas de acceso: quien vaya a entrar puede no ser quien dejó la copia. */
export function ForgetDriverView() {
  useEffect(clearDriverView, []);
  return null;
}
