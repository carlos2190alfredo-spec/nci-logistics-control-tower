import { describe, expect, it } from "vitest";
import { maintenanceState } from "@/lib/domain/maintenance-run";

const now = new Date("2026-12-29T12:00:00Z");
const run = (status: string, hoursAgo: number, safeErrorMessage: string | null = null) => ({
  status,
  startedAt: new Date(now.getTime() - hoursAgo * 3_600_000),
  safeErrorMessage,
});

describe("estado del mantenimiento diario", () => {
  it.each([
    [null, "Sin registro"],
    [run("SUCCESS", 2), "Correcto"],
    [run("SUCCESS", 30), "Atrasado"],
    [run("FAILED", 2, "Tareas con falla: mail"), "Falló"],
    [run("RUNNING", 0.05), "En curso"],
    [run("RUNNING", 3), "No terminó"],
  ])("%j → %s", (value, label) => {
    expect(maintenanceState(value, now).label).toBe(label);
  });

  it("si falló dice qué tareas", () => {
    expect(maintenanceState(run("FAILED", 2, "Tareas con falla: mail"), now).detail).toContain("mail");
  });
});
