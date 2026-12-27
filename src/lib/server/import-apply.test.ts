import { describe, expect, it, vi } from "vitest";
import type { ImportValidRow } from "@/lib/import/catalogs";
import { applyCatalogImport } from "@/lib/server/import-apply";
import { PlanLimitError } from "@/lib/server/plan-limits";
import type { Tx } from "@/lib/server/trip-creation";

const TENANT = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;

/** Tx falso: guarda lo que se crea y devuelve lo existente indicado. */
function fakeTx(opts: {
  customers?: Row[];
  vehicles?: Row[];
  equipment?: Row[];
  locations?: Row[];
  maxCustomers?: number;
  maxVehicles?: number;
  drivers?: Row[];
  maxDrivers?: number;
  services?: Row[];
  rateCards?: Row[];
}) {
  const created = {
    customers: [] as Row[],
    vehicles: [] as Row[],
    equipment: [] as Row[],
    locations: [] as Row[],
    drivers: [] as Row[],
    rates: [] as Row[],
  };
  const order: string[] = [];
  const customers = opts.customers ?? [];
  const vehicles = opts.vehicles ?? [];
  const tx = {
    $queryRaw: vi.fn(async () => {
      order.push("lock");
      return [];
    }),
    tenant: {
      findUnique: vi.fn(async () => ({
        isDemo: false,
        features: [],
        plan: { code: "STARTER", name: "Starter", maxUsers: 9, maxDrivers: opts.maxDrivers ?? 9, maxVehicles: opts.maxVehicles ?? 100, maxCustomers: opts.maxCustomers ?? 100, maxDocuments: 9 },
      })),
    },
    driver: {
      findMany: vi.fn(async () => opts.drivers ?? []),
      count: vi.fn(async () => (opts.drivers ?? []).length),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        created.drivers.push(...data);
        return { count: data.length };
      }),
    },
    serviceType: { findMany: vi.fn(async () => opts.services ?? []) },
    rateCard: {
      findMany: vi.fn(async () => opts.rateCards ?? []),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        created.rates.push(...data);
        return { count: data.length };
      }),
    },
    customerAccount: {
      findMany: vi.fn(async () => customers),
      count: vi.fn(async () => customers.length),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        created.customers.push(...data);
        return { count: data.length };
      }),
    },
    vehicle: {
      findMany: vi.fn(async () => vehicles),
      count: vi.fn(async () => vehicles.length),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        created.vehicles.push(...data);
        return { count: data.length };
      }),
    },
    equipment: {
      findMany: vi.fn(async () => opts.equipment ?? []),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        created.equipment.push(...data);
        return { count: data.length };
      }),
    },
    location: {
      findMany: vi.fn(async () => opts.locations ?? []),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        created.locations.push(...data);
        return { count: data.length };
      }),
    },
  };
  return { tx: tx as unknown as Tx, created, raw: tx, order };
}

const customerRow = (line: number, name: string, code?: string): ImportValidRow<"customers"> => ({
  line,
  data: { name, code, taxId: null, contactName: null, contactEmail: null, contactPhone: null, address: null, internalNotes: null } as never,
});
const vehicleRow = (line: number, plate: string, code = plate): ImportValidRow<"vehicles"> => ({
  line,
  data: { plate, code, type: "Camión" },
});

describe("applyCatalogImport", () => {
  it("toma el bloqueo del tenant primero y escribe tenantId en todas las filas", async () => {
    const { tx, created, order, raw } = fakeTx({});
    await applyCatalogImport(tx, { tenantId: TENANT, kind: "customers", rows: [customerRow(2, "Uno"), customerRow(3, "Dos")] });
    expect(order[0]).toBe("lock");
    expect(raw.customerAccount.createMany).toHaveBeenCalledTimes(1);
    expect(created.customers.every((row) => row.tenantId === TENANT)).toBe(true);
  });

  it("clientes sin código reciben CLI- consecutivos desde el máximo existente, sin saltos", async () => {
    const { tx, created } = fakeTx({ customers: [{ code: "CLI-0007", name: "Viejo" }] });
    const outcome = await applyCatalogImport(tx, {
      tenantId: TENANT,
      kind: "customers",
      rows: [customerRow(2, "A"), customerRow(3, "B"), customerRow(4, "C", "EXT-9")],
    });
    expect(created.customers.map((row) => row.code)).toEqual(["CLI-0008", "CLI-0009", "EXT-9"]);
    expect(outcome).toEqual({ created: 3, skippedExisting: 0 });
  });

  it("un código explícito del archivo se respeta y el generador lo salta (no asigna el mismo a otra fila)", async () => {
    const { tx, created } = fakeTx({});
    const outcome = await applyCatalogImport(tx, {
      tenantId: TENANT,
      kind: "customers",
      rows: [customerRow(2, "A"), customerRow(3, "B", "CLI-0001"), customerRow(4, "C")],
    });
    expect(created.customers.map((row) => [row.name, row.code])).toEqual([
      ["A", "CLI-0002"],
      ["B", "CLI-0001"],
      ["C", "CLI-0003"],
    ]);
    expect(new Set(created.customers.map((row) => row.code)).size).toBe(3);
    expect(outcome).toEqual({ created: 3, skippedExisting: 0 });
  });

  it("si la base guarda menos filas de las esperadas, lanza (revierte) en vez de informar filas que no existen", async () => {
    const customers = fakeTx({});
    customers.raw.customerAccount.createMany.mockResolvedValueOnce({ count: 1 });
    await expect(
      applyCatalogImport(customers.tx, { tenantId: TENANT, kind: "customers", rows: [customerRow(2, "A"), customerRow(3, "B")] }),
    ).rejects.toThrow("No se importó nada");

    const vehicles = fakeTx({});
    vehicles.raw.vehicle.createMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      applyCatalogImport(vehicles.tx, { tenantId: TENANT, kind: "vehicles", rows: [vehicleRow(2, "AB1234")] }),
    ).rejects.toBeInstanceOf(RangeError);
  });

  it("omite lo que ya existe sin distinguir mayúsculas ni tildes y no lo pisa", async () => {
    const { tx, created } = fakeTx({ customers: [{ code: "CLI-0001", name: "Importadora Panamá" }] });
    const outcome = await applyCatalogImport(tx, {
      tenantId: TENANT,
      kind: "customers",
      rows: [customerRow(2, "IMPORTADORA PANAMA"), customerRow(3, "Nuevo")],
    });
    expect(outcome).toEqual({ created: 1, skippedExisting: 1 });
    expect(created.customers).toHaveLength(1);
  });

  it("vehículos: placa y código comparten un espacio de identidad (cruce placa↔código)", async () => {
    const { tx, created } = fakeTx({ vehicles: [{ plate: "AB1234", code: "T-01" }] });
    const outcome = await applyCatalogImport(tx, {
      tenantId: TENANT,
      kind: "vehicles",
      rows: [vehicleRow(2, "ab1234"), vehicleRow(3, "ZZ9999", "t-01"), vehicleRow(4, "CD5678")],
    });
    expect(outcome).toEqual({ created: 1, skippedExisting: 2 });
    expect(created.vehicles.map((row) => row.plate)).toEqual(["CD5678"]);
  });

  it("si no caben en el plan no se escribe NADA (todo o nada)", async () => {
    const { tx, raw } = fakeTx({ maxVehicles: 2, vehicles: [{ plate: "OLD1", code: "OLD1" }] });
    await expect(
      applyCatalogImport(tx, { tenantId: TENANT, kind: "vehicles", rows: [vehicleRow(2, "A1"), vehicleRow(3, "A2")] }),
    ).rejects.toBeInstanceOf(PlanLimitError);
    expect(raw.vehicle.createMany).not.toHaveBeenCalled();
  });

  it("escribe en lotes de 500 y respeta el tope de equipos", async () => {
    const { tx, raw } = fakeTx({});
    const rows = Array.from({ length: 900 }, (_, i) => ({ line: i + 2, data: { code: `EQ-${i}`, type: "Chasis" } })) as ImportValidRow<"equipment">[];
    await applyCatalogImport(tx, { tenantId: TENANT, kind: "equipment", rows });
    expect(raw.equipment.createMany).toHaveBeenCalledTimes(2);
    const tooMany = Array.from({ length: 1001 }, (_, i) => ({ line: i + 2, data: { code: `X-${i}`, type: "Chasis" } })) as ImportValidRow<"equipment">[];
    const other = fakeTx({});
    await expect(applyCatalogImport(other.tx, { tenantId: TENANT, kind: "equipment", rows: tooMany })).rejects.toBeInstanceOf(RangeError);
    expect(other.raw.equipment.createMany).not.toHaveBeenCalled();
  });

  it("lugares: omite repetidos por nombre y conserva coordenadas opcionales", async () => {
    const { tx, created } = fakeTx({ locations: [{ name: "Patio Colón" }] });
    const outcome = await applyCatalogImport(tx, {
      tenantId: TENANT,
      kind: "locations",
      rows: [
        { line: 2, data: { name: "patio colon", address: "", latitude: null, longitude: null } },
        { line: 3, data: { name: "Puerto", address: "Balboa", latitude: 8.95, longitude: -79.56 } },
      ],
    });
    expect(outcome).toEqual({ created: 1, skippedExisting: 1 });
    expect(created.locations[0]).toMatchObject({ tenantId: TENANT, name: "Puerto", latitude: 8.95 });
  });

  const driverRow = (line: number, code: string): ImportValidRow<"drivers"> => ({
    line,
    data: { name: `Conductor ${code}`, code, license: `L-${code}`, phone: null } as never,
  });

  it("conductores: omite códigos que ya existen, escribe tenantId y respeta el cupo del plan", async () => {
    const { tx, created } = fakeTx({ drivers: [{ code: "C-1" }] });
    const outcome = await applyCatalogImport(tx, { tenantId: TENANT, kind: "drivers", rows: [driverRow(2, "c-1"), driverRow(3, "C-2")] });
    expect(outcome).toEqual({ created: 1, skippedExisting: 1 });
    expect(created.drivers).toEqual([{ tenantId: TENANT, code: "C-2", name: "Conductor C-2", license: "L-C-2", phone: null }]);

    const full = fakeTx({ drivers: [{ code: "C-1" }], maxDrivers: 2 });
    await expect(
      applyCatalogImport(full.tx, { tenantId: TENANT, kind: "drivers", rows: [driverRow(2, "C-2"), driverRow(3, "C-3")] }),
    ).rejects.toBeInstanceOf(PlanLimitError);
    expect(full.raw.driver.createMany).not.toHaveBeenCalled();
  });

  it("tarifas: resuelve cliente y servicio por código o nombre dentro de la empresa, sin pisar ni adivinar", async () => {
    const { tx, created, raw } = fakeTx({
      customers: [
        { id: "c1", code: "CLI-0001", name: "Importadora Panamá" },
        { id: "c2", code: "CLI-0002", name: "Repetido" },
        { id: "c3", code: "CLI-0003", name: "Repetido" },
      ],
      services: [
        { id: "s1", code: "FCL", name: "Contenedor lleno" },
        { id: "s2", code: "SUELTA", name: "Carga suelta" },
      ],
      rateCards: [{ customerAccountId: "c1", serviceTypeId: "s2" }],
    });
    const rate = (line: number, customer: string, service: string, amount = 25_000): ImportValidRow<"rates"> => ({
      line,
      data: { customer, service, amount },
    });
    const outcome = await applyCatalogImport(tx, {
      tenantId: TENANT,
      kind: "rates",
      actorId: "u1",
      rows: [
        rate(2, "importadora panama", "fcl"),
        rate(3, "CLI-0001", "Carga suelta"),
        rate(4, "Repetido", "FCL"),
        rate(5, "No existe", "FCL"),
        rate(6, "CLI-0002", "Contenedor lleno", 100),
        rate(7, "CLI-0001", "Contenedor lleno", 999),
      ],
    });
    expect(outcome).toMatchObject({ created: 2, skippedExisting: 2, unresolved: [4, 5] });
    expect(created.rates).toEqual([
      { tenantId: TENANT, customerAccountId: "c1", serviceTypeId: "s1", amountMinor: 25_000, currency: "USD", createdById: "u1" },
      { tenantId: TENANT, customerAccountId: "c2", serviceTypeId: "s1", amountMinor: 100, currency: "USD", createdById: "u1" },
    ]);
    expect(raw.customerAccount.findMany).toHaveBeenCalledWith({ where: { tenantId: TENANT, active: true }, select: expect.anything() });
  });
});
