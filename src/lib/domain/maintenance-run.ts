/** ¿Cómo salió la última corrida del mantenimiento diario? PURO. */
export const MAINTENANCE_JOB_NAME = "maintenance.daily";
/** Corre una vez al día: pasado este margen se considera que no ha corrido. */
export const MAINTENANCE_STALE_HOURS = 26;
/** Dura menos de un minuto: si sigue «en curso» después de esto, se cortó. */
const RUNNING_LIMIT_MINUTES = 15;

export type MaintenanceRun = { status: string; startedAt: Date; safeErrorMessage: string | null };

export type MaintenanceState = { label: string; tone: "success" | "warning" | "danger"; detail: string };

export function maintenanceState(run: MaintenanceRun | null, now: Date): MaintenanceState {
  if (!run) return { label: "Sin registro", tone: "warning", detail: "Todavía no hay ninguna corrida anotada." };
  const hours = (now.getTime() - run.startedAt.getTime()) / 3_600_000;
  if (run.status === "RUNNING") {
    return hours * 60 > RUNNING_LIMIT_MINUTES
      ? { label: "No terminó", tone: "danger", detail: "La última corrida empezó y no llegó a terminar." }
      : { label: "En curso", tone: "warning", detail: "Se está ejecutando ahora." };
  }
  if (run.status !== "SUCCESS") return { label: "Falló", tone: "danger", detail: run.safeErrorMessage ?? "Sin detalle." };
  return hours > MAINTENANCE_STALE_HOURS
    ? { label: "Atrasado", tone: "warning", detail: "La última corrida salió bien, pero hace más de un día." }
    : { label: "Correcto", tone: "success", detail: "Todas las tareas salieron bien." };
}
