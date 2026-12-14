import { z } from "zod/v4";

/** Informe del copiloto: el mismo formato lo calculan las reglas locales y lo debe devolver un proveedor externo. */
export const CopilotReportSchema = z.object({
  resumen: z.string().min(1).max(2000),
  puntos: z.array(z.string().max(500)).max(20),
  acciones: z.array(z.string().max(500)).max(20),
  prioridad: z.enum(["BAJA", "MEDIA", "ALTA"]),
});

export type CopilotReport = z.infer<typeof CopilotReportSchema>;

export type CopilotResult =
  | { status: "ok"; source: "rules" | "external"; report: CopilotReport; notice?: string }
  | { status: "blocked" | "off"; message: string };

/** Cambia cada seudónimo por su nombre, ya de vuelta en el servidor propio. */
export function restoreNames(report: CopilotReport, pseudonyms: Map<string, string>): CopilotReport {
  const restore = (text: string) => text.replace(/Conductor \d+/g, (alias) => pseudonyms.get(alias) ?? alias);
  return { ...report, resumen: restore(report.resumen), puntos: report.puntos.map(restore), acciones: report.acciones.map(restore) };
}
