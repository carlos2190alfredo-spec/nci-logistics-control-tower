import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { driverViewHazmat } from "@/lib/domain/driver-cargo";
import { DELIVERY_DB_NAME, DELIVERY_STORE } from "./delivery-store";
import { clearDriverViewUnlessOwner, DRIVER_VIEW_KEY, DRIVER_VIEW_TTL_MS, saveDriverView } from "./driver-view";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const view = { userId: "u1", tenantId: "t1", tenantSlug: "acme", trips: [] };
const saved = () => JSON.parse(store.get(DRIVER_VIEW_KEY) ?? "null");

describe("copia de viajes sin señal (ADR-071)", () => {
  it("caduca a las 24 horas y cada lectura reemplaza la anterior", () => {
    saveDriverView(view, 1_000);
    saveDriverView({ ...view, tenantId: "t2" }, 2_000);
    expect(saved()).toMatchObject({ tenantId: "t2", savedAt: 2_000, expiresAt: 2_000 + DRIVER_VIEW_TTL_MS });
    expect(store.size).toBe(1);
  });

  it.each([
    ["otra persona", { userId: "u2", tenantId: "t1" }],
    ["otra empresa", { userId: "u1", tenantId: "t2" }],
  ])("se borra si entra %s", (_, owner) => {
    saveDriverView(view);
    clearDriverViewUnlessOwner(owner);
    expect(store.size).toBe(0);
  });

  it("se conserva para su dueño y una copia ilegible se borra", () => {
    saveDriverView(view);
    clearDriverViewUnlessOwner({ userId: "u1", tenantId: "t1" });
    expect(store.size).toBe(1);
    store.set(DRIVER_VIEW_KEY, "{roto");
    clearDriverViewUnlessOwner({ userId: "u1", tenantId: "t1" });
    expect(store.size).toBe(0);
  });

  it("la pantalla sin señal lee la misma clave", () => {
    expect(readFileSync("public/offline-driver.js", "utf8")).toContain(`"${DRIVER_VIEW_KEY}"`);
  });
});

describe("carga en la copia sin señal (ADR-093)", () => {
  it("guarda ONU, clase y contactos con su etiqueta, y la pantalla sin señal los pinta", () => {
    const [order] = driverViewHazmat([
      {
        reference: "HZ-1",
        productName: "Diésel",
        unNumber: "UN1202",
        hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
        emergencyContacts: "Bomberos 103",
        authorizedRoute: null,
        authorizedSchedule: null,
      },
    ]);
    expect(order).toMatchObject({ product: "Diésel", unNumber: "UN1202", hazardClass: "Clase 3 · Líquidos inflamables", contacts: "Bomberos 103" });

    const script = readFileSync("public/offline-driver.js", "utf8");
    for (const field of ["trip.containers", "container.number", "container.seal", "container.booking", "order.unNumber", "order.hazardClass", "order.contacts"]) {
      expect(script).toContain(field);
    }
    expect(script).toContain(`"${DELIVERY_DB_NAME}"`);
    expect(script).toContain(`"${DELIVERY_STORE}"`);
  });
});
