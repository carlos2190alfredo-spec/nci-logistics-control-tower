import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * Lógica del respaldo programado (INT-08, ADR-067): crear, verificar, registrar, avisar y rotar. Los pasos reales se
 * inyectan (`scheduled.ts`), así se prueba sin base ni almacenamiento.
 */
export type ScheduledBackupDeps = {
  create: (backupDir: string) => Promise<{ entries: number }>;
  verify: (backupDir: string) => Promise<{ valid: boolean; errors: string[] }>;
  record: (result: { status: "SUCCESS" | "FAILED"; startedAt: Date; summary?: Record<string, unknown>; error?: string }) => Promise<void>;
  /** Copia fuera del equipo; ausente si no está configurada. */
  upload?: (backupDir: string, name: string) => Promise<unknown>;
  alert: (message: string) => Promise<void>;
  resolve: () => Promise<void>;
};

const PREFIX = "scheduled-";

export async function runScheduledBackup(
  options: { outputDir: string; keep: number; now?: Date },
  deps: ScheduledBackupDeps,
): Promise<{ ok: boolean; backupDir: string; removed: string[] }> {
  const startedAt = options.now ?? new Date();
  const name = `${PREFIX}${startedAt.toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "-")}`;
  const backupDir = join(options.outputDir, name);

  try {
    await mkdir(backupDir, { recursive: true });
    const { entries } = await deps.create(backupDir);
    const verification = await deps.verify(backupDir);
    if (!verification.valid) throw new Error(`Verificación fallida: ${verification.errors.join("; ")}`);
    await deps.upload?.(backupDir, name);
    await deps.record({ status: "SUCCESS", startedAt, summary: { entries, backup: name, offsite: Boolean(deps.upload) } });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "error";
    await deps.record({ status: "FAILED", startedAt, error: message });
    await deps.alert(message);
    return { ok: false, backupDir, removed: [] };
  }

  await deps.resolve();
  // Se rota solo tras un respaldo bueno, y solo lo que este script creó.
  const previous = (await readdir(options.outputDir)).filter((entry) => entry.startsWith(PREFIX)).sort();
  const removed = previous.slice(0, Math.max(0, previous.length - Math.max(1, options.keep)));
  for (const entry of removed) await rm(join(options.outputDir, entry), { recursive: true, force: true });
  return { ok: true, backupDir, removed };
}
