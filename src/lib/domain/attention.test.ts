import { describe, expect, it } from "vitest";
import { buildAttentionItems, ATTENTION_LIMITS, type AttentionContainer } from "@/lib/domain/attention";

const NOW = new Date("2026-12-03T15:00:00Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

describe("bandeja «Requiere atención hoy» (ADR-039)", () => {
  it("sin nada pendiente, la bandeja está vacía", () => {
    expect(buildAttentionItems({ trips: [{ id: "t1", reference: "TR-1", status: "IN_TRANSIT", scheduledAt: inHours(-3) }] }, NOW)).toEqual([]);
  });

  it("una entrega fallida es crítica y va primero", () => {
    const items = buildAttentionItems(
      { trips: [
        { id: "a", reference: "TR-A", status: "CONFIRMED", scheduledAt: inHours(20) },
        { id: "b", reference: "TR-B", status: "DELIVERY_FAILED", scheduledAt: inHours(-5) },
      ] }, NOW);
    expect(items[0]).toMatchObject({ kind: "delivery_failed", severity: "critical" });
    expect(items.map((i) => i.kind)).toContain("unassigned_soon");
  });

  it("un viaje sin unidad: crítico a ≤2 h o vencido, aviso hasta 24 h, nada después", () => {
    const sev = (h: number) => buildAttentionItems({ trips: [{ id: "x", reference: "TR-X", status: "CONFIRMED", scheduledAt: inHours(h) }] }, NOW)[0]?.severity;
    expect(sev(-1)).toBe("critical");
    expect(sev(1.5)).toBe("critical");
    expect(sev(10)).toBe("warning");
    expect(sev(ATTENTION_LIMITS.unassignedSoonHours + 1)).toBeUndefined();
  });

  it("una unidad asignada que no salió avisa solo pasada la tolerancia", () => {
    const at = (min: number) => buildAttentionItems({ trips: [{ id: "x", reference: "TR-X", status: "ASSIGNED", scheduledAt: new Date(NOW.getTime() - min * 60_000) }] }, NOW);
    expect(at(10)).toEqual([]);
    expect(at(45)[0]).toMatchObject({ kind: "late_departure", severity: "warning" });
  });

  it("una prueba de entrega enviada espera aprobación", () => {
    const items = buildAttentionItems({ trips: [{ id: "p", reference: "TR-P", status: "EVIDENCE_SUBMITTED", scheduledAt: inHours(-9), proof: { status: "SUBMITTED" } }] }, NOW);
    expect(items[0]).toMatchObject({ kind: "proof_to_approve" });
  });

  it("solicitudes: solo las pendientes con más de 4 h", () => {
    const req = (status: string, hoursAgo: number) => ({ id: `${status}${hoursAgo}`, reference: "SR-1", status, createdAt: inHours(-hoursAgo) });
    expect(buildAttentionItems({ trips: [], requests: [req("REQUESTED", 1), req("CONVERTED", 30), req("INFORMATION_REQUIRED", 30)] }, NOW)).toEqual([]);
    expect(buildAttentionItems({ trips: [], requests: [req("UNDER_REVIEW", 5)] }, NOW)[0]).toMatchObject({ kind: "request_waiting" });
  });

  it("incidencias: solo abiertas de prioridad alta o crítica", () => {
    const inc = (priority: "LOW" | "HIGH" | "CRITICAL", status = "OPEN") => ({ id: priority + status, category: "Retraso", priority, status });
    const items = buildAttentionItems({ trips: [], incidents: [inc("LOW"), inc("HIGH"), inc("CRITICAL"), inc("CRITICAL", "RESOLVED")] }, NOW);
    expect(items.map((i) => i.severity)).toEqual(["critical", "warning"]);
  });

  it("servicios de flota: vencido primero que por vencer, ambos como aviso y enlazados a mantenimiento", () => {
    const items = buildAttentionItems(
      {
        trips: [],
        servicesDue: [
          { assetType: "VEHICULO", assetCode: "VH-2", state: "due_soon", daysLeft: 9 },
          { assetType: "EQUIPO", assetCode: "EQ-1", state: "overdue", daysLeft: -4 },
        ],
      },
      NOW,
    );
    expect(items.map((i) => i.title)).toEqual(["Servicio vencido · EQ-1", "Servicio por vencer · VH-2"]);
    expect(items.every((i) => i.kind === "service_due" && i.severity === "warning" && i.path === "/maintenance")).toBe(true);
    expect(items[0].detail).toContain("Venció hace 4 días");
    expect(buildAttentionItems({ trips: [] }, NOW)).toEqual([]);
  });

  it("los servicios de flota van detrás de lo operativo, son pocos y el resto se resume", () => {
    const services = Array.from({ length: 12 }, (_, i) => ({ assetType: "VEHICULO" as const, assetCode: `VH-${String(i).padStart(2, "0")}`, state: "overdue" as const, daysLeft: -(i + 1) }));
    const trip = { id: "t1", reference: "TR-1", status: "DELIVERY_FAILED" as const, scheduledAt: inHours(-3) };
    const request = { id: "r1", reference: "SOL-1", status: "REQUESTED", createdAt: inHours(-6) };
    const items = buildAttentionItems({ trips: [trip], requests: [request], servicesDue: services }, NOW);
    // Lo operativo primero; luego a lo sumo 3 servicios (los más atrasados) y una fila-resumen.
    expect(items.map((i) => i.kind)).toEqual(["delivery_failed", "request_waiting", "service_due", "service_due", "service_due", "service_due"]);
    expect(items.slice(2, 5).map((i) => i.title)).toEqual(["Servicio vencido · VH-11", "Servicio vencido · VH-10", "Servicio vencido · VH-09"]);
    expect(items[5].title).toBe("9 servicios de flota más por vencer");
    expect(buildAttentionItems({ trips: [], servicesDue: services }, NOW)).toHaveLength(4);
  });

  it("el resultado es estable y está acotado", () => {
    const trips = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, reference: `TR-${i}`, status: "CONFIRMED" as const, scheduledAt: inHours(1) }));
    const first = buildAttentionItems({ trips }, NOW);
    expect(first).toHaveLength(ATTENTION_LIMITS.maxItems);
    expect(buildAttentionItems({ trips: [...trips].reverse() }, NOW)).toEqual(first);
  });
});

describe("mensajes para el cliente por revisar (ADR-077)", () => {
  it("aparecen en una sola fila que lleva a la lista de revisión", () => {
    expect(buildAttentionItems({ trips: [], messagesToReview: 0 }, NOW)).toEqual([]);
    expect(buildAttentionItems({ trips: [], messagesToReview: 1 }, NOW)).toMatchObject([
      { kind: "message_to_review", path: "/incidents?ver=revisar", title: "1 mensaje para clientes por revisar" },
    ]);
    expect(buildAttentionItems({ trips: [], messagesToReview: 3 }, NOW)[0]?.title).toBe("3 mensajes para clientes por revisar");
  });

  it("contenedores: avisa el retiro o la devolución por vencer o vencidos, y nada si ya se hicieron", () => {
    const day = (value: string) => new Date(`${value}T00:00:00Z`);
    const container = (over: Partial<AttentionContainer> & { id: string }): AttentionContainer => ({
      reference: over.id, status: "LIBERADO", pickupDeadline: null, returnDeadline: null, gateOutAt: null, emptyReturnedAt: null, ...over,
    });
    const items = buildAttentionItems({ trips: [], containers: [
      container({ id: "vencido", pickupDeadline: day("2026-12-01") }),
      container({ id: "cerca", status: "GATE_OUT", gateOutAt: day("2026-12-01"), pickupDeadline: day("2026-12-01"), returnDeadline: day("2026-12-05") }),
      container({ id: "lejos", returnDeadline: day("2026-12-20") }),
      container({ id: "retirado", status: "RETIRADO", pickupDeadline: day("2026-12-01") }),
      container({ id: "devuelto", status: "VACIO_DEVUELTO", returnDeadline: day("2026-12-01") }),
      container({ id: "cancelado", status: "CANCELADO", returnDeadline: day("2026-12-01") }),
    ] }, NOW);
    expect(items.map((i) => [i.title, i.severity, i.detail])).toEqual([
      ["Retiro vencido · vencido", "critical", "Venció hace 2 días."],
      ["Devolución por vencer · cerca", "warning", "Vence en 2 días."],
    ]);
  });

  it("contenedores: a lo sumo tres filas y el resto resumido", () => {
    const containers = [1, 2, 3, 4, 5].map((n) => ({
      id: `c${n}`, reference: `CNT-${n}`, status: "LIBERADO" as const, pickupDeadline: new Date("2026-12-03T00:00:00Z"),
      returnDeadline: null, gateOutAt: null, emptyReturnedAt: null,
    }));
    const items = buildAttentionItems({ trips: [], containers }, NOW);
    expect(items).toHaveLength(4);
    expect(items[3]!.title).toBe("2 contenedores más con fecha límite cercana");
  });

  it("una incidencia vencida sale una sola vez, como vencida, y las que sobran se resumen", () => {
    const overdue = [1, 2, 3, 4, 5].map((n) => ({ id: `i${n}`, category: "Retraso", priority: n === 1 ? ("CRITICAL" as const) : ("MEDIUM" as const) }));
    const items = buildAttentionItems({ trips: [], incidents: [{ ...overdue[0]!, status: "OPEN" }], overdueIncidents: overdue }, NOW);
    expect(items.filter((item) => item.id === "incident:i1")).toEqual([expect.objectContaining({ kind: "incident_overdue", severity: "critical" })]);
    expect(items).toHaveLength(ATTENTION_LIMITS.maxOverdueIncidents + 1);
    expect(items.at(-1)).toMatchObject({ id: "incident:overdue-more", title: "2 incidencias vencidas más" });
  });
});
