/**
 * Un respaldo completo pensado para una tarea programada: `pnpm backup:scheduled`.
 *
 * - `BACKUP_OUTPUT_DIR`: dónde se guarda en este equipo.
 * - `BACKUP_OFFSITE_*`: almacén externo compatible con S3; sin ellas la copia NO sale del equipo.
 * - `BACKUP_KEEP`: cuántos conservar (14 por defecto).
 * - Origen: como `backup:all` (`BACKUP_DATABASE_URL`, variables de almacenamiento, `BACKUP_ENCRYPTION_KEY`).
 * - El resultado queda en `job_runs` de la base de `DATABASE_URL` (panel «Estado del sistema») y un fallo levanta
 *   una alerta. No programa nada por sí mismo: quién lo ejecuta y cada cuánto es decisión del dueño (ADR-067).
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });

import { join } from "node:path";
import { raiseAlert, resolveAlert } from "../../src/lib/observability/alerts";
import { getDb } from "../../src/lib/server/db";
import { backupConfig } from "./config-backup";
import { createManifest, saveManifest } from "./manifest";
import { backupMinio } from "./minio-backup";
import { readOffsiteConfig, uploadBackup } from "./offsite";
import { backupPostgres } from "./postgres-backup";
import { runScheduledBackup } from "./scheduled-run";
import { verifyBackup } from "./verify-backup";

const JOB = "backup:scheduled";
const ALERT_KEY = "backup.failed";

async function main() {
  const outputDir = process.env.BACKUP_OUTPUT_DIR?.trim() || join(process.cwd(), "backups");
  const keep = Number.parseInt(process.env.BACKUP_KEEP ?? "14", 10) || 14;
  const offsite = readOffsiteConfig();
  if (!offsite) console.warn("Aviso: sin BACKUP_OFFSITE_* la copia queda solo en este equipo.");
  const db = getDb();

  const result = await runScheduledBackup(
    { outputDir, keep },
    {
      async create(backupDir) {
        const manifest = createManifest();
        await backupPostgres(backupDir, manifest);
        await backupMinio(backupDir, manifest);
        await backupConfig(backupDir, manifest);
        await saveManifest(manifest, join(backupDir, "manifest.json"));
        return { entries: manifest.entryCount };
      },
      verify: verifyBackup,
      upload: offsite ? (backupDir, name) => uploadBackup(backupDir, name, offsite) : undefined,
      async record({ status, startedAt, summary, error }) {
        const finishedAt = new Date();
        await db.jobRun.create({
          data: {
            jobName: JOB,
            status,
            startedAt,
            finishedAt,
            durationMs: finishedAt.getTime() - startedAt.getTime(),
            triggeredBy: "schedule",
            summaryJson: summary ? JSON.parse(JSON.stringify(summary)) : undefined,
            safeErrorMessage: error,
          },
        });
      },
      async alert(message) {
        await raiseAlert({ severity: "P1", source: "backup", title: "El respaldo programado falló", description: message, dedupeKey: ALERT_KEY });
      },
      async resolve() {
        await resolveAlert(ALERT_KEY);
      },
    },
  );

  console.log(result.ok ? `Respaldo verificado: ${result.backupDir}` : "El respaldo falló.");
  await db.$disconnect();
  process.exit(result.ok ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error("Respaldo programado:", error instanceof Error ? error.message : "error");
  process.exit(1);
});
