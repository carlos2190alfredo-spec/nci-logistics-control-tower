import { raiseAlert, resolveAlert } from "@/lib/observability/alerts";
import { getDb } from "@/lib/server/db";

/**
 * INT-08: un respaldo programado que deja de correr no falla, simplemente no aparece. El mantenimiento diario avisa
 * cuando el último correcto es más viejo que la pérdida máxima aceptada (24 h, con margen). Si nunca hubo uno, no
 * dice nada: el respaldo todavía no está configurado.
 */
export const BACKUP_MAX_AGE_MS = 26 * 60 * 60 * 1000;
const ALERT_KEY = "backup.stale";

export async function alertIfBackupStale(now: Date = new Date()): Promise<void> {
  const last = await getDb().jobRun.findFirst({
    where: { jobName: "backup:scheduled", status: "SUCCESS" },
    orderBy: { startedAt: "desc" },
    select: { startedAt: true },
  });
  if (!last) return;

  if (now.getTime() - last.startedAt.getTime() <= BACKUP_MAX_AGE_MS) {
    await resolveAlert(ALERT_KEY);
    return;
  }
  await raiseAlert({
    severity: "P1",
    source: "backup",
    title: "No hay un respaldo reciente",
    description: `El último respaldo programado correcto es de ${last.startedAt.toISOString()}. Revise el equipo que lo ejecuta.`,
    dedupeKey: ALERT_KEY,
  });
}
