"use client";

import type { HazmatClass } from "@/generated/prisma";
import type { DriverContainer } from "@/lib/domain/driver-cargo";
import { hazmatClassLabel } from "@/lib/ui/hazmat";

/**
 * Copia mínima de los viajes del conductor para verlos al abrir la app sin señal (D9, ADR-071). Hay un solo hueco en
 * el teléfono: cada lectura con señal lo reemplaza entero. La lee `public/offline-driver.js`, que repite la clave y
 * el formato: si cambian aquí, cambian allí.
 */
export const DRIVER_VIEW_KEY = "nci-lct:driver-view";
export const DRIVER_VIEW_TTL_MS = 24 * 60 * 60 * 1000;

/** Lo de la carga peligrosa que el conductor necesita en carretera aunque no haya señal. */
export type DriverViewHazmat = {
  reference: string;
  product: string;
  unNumber: string | null;
  hazardClass: string;
  contacts: string | null;
  route: string | null;
  schedule: string | null;
};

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

/** Las órdenes de carga peligrosa tal como se guardan para verlas sin señal (mismos campos que la tarjeta). */
export function driverViewHazmat(
  orders: ReadonlyArray<{
    reference: string;
    productName: string;
    unNumber: string | null;
    hazardClass: HazmatClass;
    emergencyContacts: string | null;
    authorizedRoute: string | null;
    authorizedSchedule: string | null;
  }>,
): DriverViewHazmat[] {
  return orders.map((order) => ({
    reference: order.reference,
    product: order.productName,
    unNumber: order.unNumber,
    hazardClass: hazmatClassLabel[order.hazardClass],
    contacts: order.emergencyContacts,
    route: order.authorizedRoute,
    schedule: order.authorizedSchedule,
  }));
}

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
