import { describe, expect, it } from "vitest";
import { maintenanceCostByAsset, normalizeAssetCode, withMaintenanceCost, type AssetGroupLike, type MaintenanceCostLite } from "./asset-profitability";
import { summarizeProfitability } from "./profitability";

const group = (key: string, revenue: number, cost: number, count = 1): AssetGroupLike => ({
  key,
  label: key,
  count,
  summary: summarizeProfitability([
    { kind: "INGRESO", category: "TARIFA_BASE", amount: revenue },
    { kind: "COSTO", category: "COMBUSTIBLE", amount: cost },
  ]),
});

const order = (over: Partial<MaintenanceCostLite> = {}): MaintenanceCostLite => ({
  assetType: "VEHICULO",
  assetCode: "VH-1",
  status: "COMPLETADO",
  cost: 100,
  ...over,
});

describe("maintenanceCostByAsset", () => {
  it("suma solo órdenes completadas con costo del tipo pedido", () => {
    const map = maintenanceCostByAsset(
      [
        order({ cost: 100.5 }),
        order({ cost: 49.5 }),
        order({ status: "PROGRAMADO", cost: 999 }),
        order({ status: "CANCELADO", cost: 999 }),
        order({ cost: null }),
        order({ cost: 0 }),
        order({ assetType: "EQUIPO", cost: 700 }),
      ],
      "VEHICULO",
    );
    expect([...map.entries()]).toEqual([["VH-1", { label: "VH-1", cost: 150 }]]);
  });

  it("el código no distingue mayúsculas ni espacios en los extremos", () => {
    const map = maintenanceCostByAsset([order({ assetCode: " vh-1 ", cost: 10 }), order({ assetCode: "VH-1", cost: 5 })], "VEHICULO");
    expect(map.size).toBe(1);
    expect(map.get(normalizeAssetCode("vh-1"))?.cost).toBe(15);
  });
});

describe("withMaintenanceCost", () => {
  it("resta el mantenimiento al margen y ordena por margen neto", () => {
    const rows = withMaintenanceCost(
      [group("VH-1", 1000, 400), group("VH-2", 800, 100)],
      new Map([["VH-1", { label: "VH-1", cost: 500 }]]),
    );
    expect(rows.map((r) => [r.key, r.summary.margin, r.maintenanceCost, r.netMargin, r.netMarginPct])).toEqual([
      ["VH-2", 700, 0, 700, 87.5],
      ["VH-1", 600, 500, 100, 10],
    ]);
  });

  it("un activo con mantenimiento y sin viajes aparece como costo puro", () => {
    const rows = withMaintenanceCost([group("VH-1", 1000, 0)], new Map([["VH-9", { label: "vh-9", cost: 250 }]]));
    const idle = rows.find((r) => r.key === "VH-9")!;
    expect(idle).toMatchObject({ label: "vh-9", count: 0, maintenanceCost: 250, netMargin: -250, netMarginPct: -100 });
    expect(rows[0].key).toBe("VH-1");
  });

  it("une el mantenimiento aunque el código del viaje difiera en mayúsculas", () => {
    const rows = withMaintenanceCost([group("vh-1", 500, 0)], new Map([["VH-1", { label: "VH-1", cost: 100 }]]));
    expect(rows).toHaveLength(1);
    expect(rows[0].netMargin).toBe(400);
  });

  it("sin mantenimiento el margen neto es el margen del viaje", () => {
    const [row] = withMaintenanceCost([group("VH-1", 300, 100)], new Map());
    expect(row.netMargin).toBe(row.summary.margin);
    expect(row.netMarginPct).toBe(row.summary.marginPct);
  });

  it("sin datos devuelve una lista vacía", () => {
    expect(withMaintenanceCost([], new Map())).toEqual([]);
  });

  it("con ingresos y un mantenimiento mayor que el margen el neto es negativo y el porcentaje también", () => {
    const [row] = withMaintenanceCost([group("VH-1", 1000, 200)], new Map([["VH-1", { label: "VH-1", cost: 1300 }]]));
    expect(row).toMatchObject({ netMargin: -500, netMarginPct: -50 });
  });

  it("dos grupos con el mismo código normalizado descuentan el mantenimiento una sola vez", () => {
    const rows = withMaintenanceCost([group("VH-1", 500, 0), group("vh-1", 300, 0)], new Map([["VH-1", { label: "VH-1", cost: 100 }]]));
    expect(rows.reduce((sum, r) => sum + r.maintenanceCost, 0)).toBe(100);
  });

  it("marca como sin activo el costo puro cuyo código no existe en la flota, y solo ese", () => {
    const maintenance = new Map([
      ["VH-1", { label: "VH-1", cost: 10 }],
      ["VH-FANTASMA", { label: "vh fantasma", cost: 20 }],
      ["VH-PARADO", { label: "VH-PARADO", cost: 30 }],
    ]);
    const rows = withMaintenanceCost([group("VH-1", 500, 0)], maintenance, new Set(["VH-1", "VH-PARADO"]));
    expect(Object.fromEntries(rows.map((r) => [r.key, r.unmatched]))).toEqual({ "VH-1": false, "VH-FANTASMA": true, "VH-PARADO": false });
    // Sin la lista de la flota no se puede juzgar: nada se marca.
    expect(withMaintenanceCost([], maintenance).every((r) => !r.unmatched)).toBe(true);
  });
});
