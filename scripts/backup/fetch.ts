/**
 * Baja una copia externa para verificarla o restaurarla: `pnpm backup:fetch <nombre> [carpeta]`.
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });

import { join } from "node:path";
import { downloadBackup, readOffsiteConfig } from "./offsite";
import { verifyBackup } from "./verify-backup";

async function main() {
  const [name, target] = process.argv.slice(2);
  if (!name) throw new Error("Uso: pnpm backup:fetch <nombre> [carpeta]");
  const offsite = readOffsiteConfig();
  if (!offsite) throw new Error("Faltan las variables BACKUP_OFFSITE_*");
  const dir = target ?? join(process.cwd(), "backups", `fetched-${name}`);
  await downloadBackup(name, dir, offsite);
  const result = await verifyBackup(dir);
  console.log(result.valid ? `Copia verificada en ${dir}` : "La copia descargada no pasa la verificación.");
  process.exit(result.valid ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error("backup:fetch:", error instanceof Error ? error.message : "error");
  process.exit(1);
});
