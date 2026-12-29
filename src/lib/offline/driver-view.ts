"use client";

import type { DriverContainer, DriverViewHazmat } from "@/lib/domain/driver-cargo";

/**
 * Copia mínima de los viajes del conductor para verlos al abrir la app sin señal (D9, ADR-071). Hay un solo hueco en
 * el teléfono: cada lectura con señal lo reemplaza entero. La lee `public/offline-driver.js`, que repite la clave y
 * el formato: si cambian aquí, cambian allí.
 */
export const DRIVER_VIEW_KEY = "nci-lct:driver-view";
export const DRIVER_VIEW_TTL_MS = 24 * 60 * 60 * 1000;

/** Solo lo que se muestra: sin ids de viaje, sin cliente, sin evidencia ni incidencias. */
export type DriverViewTrip = {
  reference: string;
  status: string;
  origin: string;
  destination: string;
  scheduled: string;
  unit: string;
  containers: DriverContainer[];
  hazmat: DriverViewHazmat[];
  /** La salida está frenada por la carga peligrosa. */
  blocked: boolean;
};

export type DriverViewInput = { userId: string; tenantId: string; tenantSlug: string; trips: DriverViewTrip[] };

export function saveDriverView(input: DriverViewInput, now = Date.now()) {
  try {
    window.localStorage.setItem(
      DRIVER_VIEW_KEY,
      JSON.stringify({ version: 1, savedAt: now, expiresAt: now + DRIVER_VIEW_TTL_MS, ...input }),
    );
  } catch {
    // Sin almacenamiento disponible la app sigue igual; solo no habrá vista sin señal.
  }
}

export function clearDriverView() {
  try {
    window.localStorage.removeItem(DRIVER_VIEW_KEY);
  } catch {
    // Nada que borrar si el almacenamiento no existe.
  }
}

/** Borra la copia si es de otra persona o de otra empresa. Una copia ilegible también se borra. */
export function clearDriverViewUnlessOwner(owner: { userId: string; tenantId: string }) {
  try {
    const raw = window.localStorage.getItem(DRIVER_VIEW_KEY);
    if (!raw) return;
    const view = JSON.parse(raw) as { userId?: string; tenantId?: string };
    if (view.userId !== owner.userId || view.tenantId !== owner.tenantId) clearDriverView();
  } catch {
    clearDriverView();
  }
}
