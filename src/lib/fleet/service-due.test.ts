import { describe, expect, it } from "vitest";
import { computeServicesDue, serviceDueSummary, type ServiceOrderLite } from "@/lib/fleet/service-due";

// 2026-12-04 12:00 en Panamá (UTC-5) = 17:00Z.
const NOW = new Date("2026-12-04T17:00:00Z");

function order(overrides: Partial<ServiceOrderLite> = {}): ServiceOrderLite {
  return {
    assetType: "VEHICULO",
    assetCode: "VH-1",
    type: "PREVENTIVO",
    status: "COMPLETADO",
    createdAt: new Date("2026-06-01T00:00:00Z"),
    completedAt: new Date("2026-06-02T00:00:00Z"),
    odometerKm: 100_000,
    nextServiceAt: new Date("2026-12-01T00:00:00Z"),
    nextServiceKm: 110_000,
    ...overrides,
  };
}

describe("computeServicesDue", () => {
  it("marca como vencido un próximo servicio con fecha pasada", () => {
    const [due] = computeServicesDue([order()], NOW);
    expect(due).toMatchObject({ assetCode: "VH-1", state: "overdue", daysLeft: -3, dueKm: 110_000, lastKm: 100_000 });
  });

  it("marca como por vencer dentro de la ventana y no avisa fuera de ella", () => {
    const soon = computeServicesDue([order({ nextServiceAt: new Date("2026-12-20T00:00:00Z") })], NOW);
    expect(soon[0]).toMatchObject({ state: "due_soon", daysLeft: 16 });
    expect(computeServicesDue([order({ nextServiceAt: new Date("2027-02-01T00:00:00Z") })], NOW)).toEqual([]);
  });

  it("el día de la fecha cuenta como «hoy» y no como vencido, con «hoy» en hora de Panamá", () => {
    const [today] = computeServicesDue([order({ nextServiceAt: new Date("2026-12-04T00:00:00Z") })], NOW);
    expect(today).toMatchObject({ state: "due_soon", daysLeft: 0 });
    // 23:30 en Panamá del 4 = 04:30Z del 5: sigue siendo el día 4 allí.
    const lateNight = new Date("2026-12-05T04:30:00Z");
    expect(computeServicesDue([order({ nextServiceAt: new Date("2026-12-04T00:00:00Z") })], lateNight)[0]).toMatchObject({ daysLeft: 0 });
    // Pasada la medianoche en Panamá ya venció.
    const nextDay = new Date("2026-12-05T05:30:00Z");
    expect(computeServicesDue([order({ nextServiceAt: new Date("2026-12-04T00:00:00Z") })], nextDay)[0]).toMatchObject({ state: "overdue", daysLeft: -1 });
  });

  it("no avisa sin orden completada, con la orden aún abierta, cancelada o sin fecha", () => {
    expect(computeServicesDue([order({ status: "PROGRAMADO", completedAt: null })], NOW)).toEqual([]);
    expect(computeServicesDue([order({ status: "CANCELADO" })], NOW)).toEqual([]);
    expect(computeServicesDue([order({ nextServiceAt: null })], NOW)).toEqual([]);
    expect(computeServicesDue([], NOW)).toEqual([]);
  });

  it("el km nunca dispara el aviso por sí solo", () => {
    const orders = [order({ nextServiceAt: null, nextServiceKm: 100_500, odometerKm: 100_400 }), order({ assetCode: "VH-2", odometerKm: 999_999, nextServiceKm: 1_000, nextServiceAt: new Date("2027-06-01T00:00:00Z") })];
    expect(computeServicesDue(orders, NOW)).toEqual([]);
  });

  it("la orden completada más reciente con próximo servicio reemplaza a la anterior", () => {
    const old = order({ completedAt: new Date("2026-03-01T00:00:00Z"), nextServiceAt: new Date("2026-09-01T00:00:00Z") });
    const recent = order({ completedAt: new Date("2026-11-20T00:00:00Z"), nextServiceAt: new Date("2027-05-20T00:00:00Z") });
    expect(computeServicesDue([old, recent], NOW)).toEqual([]);
    expect(computeServicesDue([recent, old], NOW)).toEqual([]);
  });

  it("una orden correctiva completada después no borra el servicio preventivo pendiente", () => {
    const repair = order({ type: "CORRECTIVO", completedAt: new Date("2026-11-30T00:00:00Z"), nextServiceAt: null, nextServiceKm: null, odometerKm: 101_000 });
    const [due] = computeServicesDue([order(), repair], NOW);
    expect(due).toMatchObject({ state: "overdue", lastKm: 101_000 });
  });

  it("una orden preventiva abierta creada después ya cubre el servicio; una correctiva no", () => {
    const planned = order({ status: "PROGRAMADO", completedAt: null, createdAt: new Date("2026-11-25T00:00:00Z"), nextServiceAt: null, nextServiceKm: null });
    expect(computeServicesDue([order(), planned], NOW)).toEqual([]);
    expect(computeServicesDue([order(), { ...planned, type: "INSPECCION" }], NOW)).toEqual([]);
    expect(computeServicesDue([order(), { ...planned, type: "CORRECTIVO" }], NOW)).toHaveLength(1);
    // Una orden abierta ANTERIOR a la completada no cubre nada.
    expect(computeServicesDue([order(), { ...planned, createdAt: new Date("2026-05-01T00:00:00Z") }], NOW)).toHaveLength(1);
  });

  it("completar la orden que cubría el servicio cierra el aviso, aunque no declare un nuevo próximo servicio", () => {
    const done = order({
      type: "PREVENTIVO", status: "COMPLETADO", createdAt: new Date("2026-11-25T00:00:00Z"), completedAt: new Date("2026-12-03T00:00:00Z"),
      nextServiceAt: null, nextServiceKm: null, odometerKm: 108_000,
    });
    expect(computeServicesDue([order(), done], NOW)).toEqual([]);
    expect(computeServicesDue([order(), { ...done, type: "INSPECCION" }], NOW)).toEqual([]);
    // Una correctiva completada después NO cierra el preventivo pendiente.
    expect(computeServicesDue([order(), { ...done, type: "CORRECTIVO" }], NOW)).toHaveLength(1);
    // Y si la nueva orden sí declara próximo servicio, pasa a ser la ancla con su fecha.
    const [next] = computeServicesDue([order(), { ...done, nextServiceAt: new Date("2026-12-10T00:00:00Z") }], NOW);
    expect(next).toMatchObject({ state: "due_soon", daysLeft: 6, lastKm: 108_000 });
  });

  it("una preventiva planificada mientras la orden ancla seguía en progreso también cubre el servicio", () => {
    const anchorInProgressLater = order({ createdAt: new Date("2026-11-20T00:00:00Z"), completedAt: new Date("2026-12-02T00:00:00Z") });
    const planned = order({ status: "PROGRAMADO", completedAt: null, createdAt: new Date("2026-11-28T00:00:00Z"), nextServiceAt: null, nextServiceKm: null });
    expect(computeServicesDue([anchorInProgressLater, planned], NOW)).toEqual([]);
  });

  it("el código del activo no distingue mayúsculas ni espacios en los extremos", () => {
    const planned = order({ assetCode: " vh-1 ", status: "PROGRAMADO", completedAt: null, createdAt: new Date("2026-11-25T00:00:00Z"), nextServiceAt: null, nextServiceKm: null });
    expect(computeServicesDue([order(), planned], NOW)).toEqual([]);
  });

  it("separa vehículos de equipos con el mismo código y ordena por urgencia", () => {
    const list = computeServicesDue(
      [
        order({ assetCode: "X-1", nextServiceAt: new Date("2026-12-10T00:00:00Z") }),
        order({ assetType: "EQUIPO", assetCode: "X-1", nextServiceAt: new Date("2026-11-01T00:00:00Z") }),
        order({ assetCode: "A-1", nextServiceAt: new Date("2026-12-10T00:00:00Z") }),
      ],
      NOW,
    );
    expect(list.map((d) => `${d.assetType}:${d.assetCode}:${d.daysLeft}`)).toEqual(["EQUIPO:X-1:-33", "VEHICULO:A-1:6", "VEHICULO:X-1:6"]);
  });
});

describe("serviceDueSummary", () => {
  it("redacta el estado en lenguaje claro", () => {
    expect(serviceDueSummary({ state: "overdue", daysLeft: -1 })).toBe("Venció hace 1 día");
    expect(serviceDueSummary({ state: "overdue", daysLeft: -12 })).toBe("Venció hace 12 días");
    expect(serviceDueSummary({ state: "due_soon", daysLeft: 0 })).toBe("Vence hoy");
    expect(serviceDueSummary({ state: "due_soon", daysLeft: 1 })).toBe("Vence mañana");
    expect(serviceDueSummary({ state: "due_soon", daysLeft: 9 })).toBe("Vence en 9 días");
  });
});
