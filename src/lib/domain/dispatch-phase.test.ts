import { describe, expect, it } from "vitest";
import { TripStatus } from "@/generated/prisma";
import {
  DISPATCH_PHASES,
  countByDispatchPhase,
  dispatchPhaseOf,
  parseTripsView,
  isDispatchPhaseKey,
  statusesOfPhase,
  tripStateLayers,
} from "@/lib/domain/dispatch-phase";

const ALL = Object.values(TripStatus) as TripStatus[];

describe("fases de despacho (ADR-039)", () => {
  it("todo estado activo pertenece a exactamente una fase y los terminales a ninguna", () => {
    for (const status of ALL) {
      const phase = dispatchPhaseOf(status);
      if (status === "CLOSED" || status === "CANCELLED") expect(phase, status).toBeNull();
      else expect(DISPATCH_PHASES.map((p) => p.key), status).toContain(phase);
    }
  });

  it("hay seis fases y todas se cuentan aunque estén vacías", () => {
    expect(DISPATCH_PHASES).toHaveLength(6);
    const counts = countByDispatchPhase([{ status: "CONFIRMED" }, { status: "SCHEDULED" }, { status: "IN_TRANSIT" }, { status: "CLOSED" }]);
    expect(counts).toEqual({ por_asignar: 2, asignado: 0, en_ruta: 1, en_entrega: 0, por_cerrar: 0, requiere_atencion: 0 });
  });

  it("el flujo normal avanza de fase sin retroceder", () => {
    const order = DISPATCH_PHASES.map((p) => p.key);
    const flow: TripStatus[] = ["CONFIRMED", "ASSIGNED", "EN_ROUTE_TO_ORIGIN", "IN_TRANSIT", "ARRIVED_AT_DESTINATION", "DELIVERED", "EVIDENCE_APPROVED"];
    const idx = flow.map((s) => order.indexOf(dispatchPhaseOf(s)!));
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it("los estados de cada fase son los mismos que la cuentan, sin terminales ni repetidos (filtro en la base)", () => {
    const listed = DISPATCH_PHASES.flatMap((phase) => statusesOfPhase(phase.key));
    expect([...listed].sort()).toEqual(ALL.filter((status) => status !== "CLOSED" && status !== "CANCELLED").sort());
    for (const phase of DISPATCH_PHASES) for (const status of statusesOfPhase(phase.key)) expect(dispatchPhaseOf(status)).toBe(phase.key);
  });

  it("suma las filas ya agrupadas por estado", () => {
    expect(countByDispatchPhase([{ status: "CONFIRMED", count: 40 }, { status: "SCHEDULED", count: 2 }, { status: "IN_TRANSIT", count: 7 }]))
      .toMatchObject({ por_asignar: 42, en_ruta: 7, asignado: 0 });
  });

  it("valida la clave de fase que llega por la URL", () => {
    expect(isDispatchPhaseKey("en_ruta")).toBe(true);
    for (const bad of ["EN_RUTA", "<script>", "", undefined, 3]) expect(isDispatchPhaseKey(bad)).toBe(false);
  });

  it("las tres capas dicen lo mismo con distinto detalle", () => {
    expect(tripStateLayers("DRIVER_CONFIRMED")).toEqual({ customer: "Unidad asignada", phase: "Asignado", technical: "DRIVER_CONFIRMED" });
    expect(tripStateLayers("CLOSED").phase).toBe("Cerrado");
    expect(tripStateLayers("CANCELLED").phase).toBe("Cancelado");
  });

  it("la vista solo acepta «tablero»; cualquier otro valor cae en la lista", () => {
    expect(parseTripsView("tablero")).toBe("tablero");
    for (const bad of [undefined, "", "lista", "TABLERO", "<script>", ["tablero"], 1]) expect(parseTripsView(bad)).toBe("lista");
  });
});
