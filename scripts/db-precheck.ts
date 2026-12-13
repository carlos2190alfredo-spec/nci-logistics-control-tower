/**
 * Cuenta, sin modificar nada, las filas que impedirían aplicar las restricciones de integridad (ADR-067).
 *
 *   pnpm db:precheck    # antes de `pnpm db:deploy`
 *
 * Solo conteos: no imprime datos. Un host que no es local exige `CONFIRM_DB_HOST`, como el resto de scripts.
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });

import { PrismaClient } from "../src/generated/prisma";
import { precheckData } from "./lib/db-integrity";
import { requireConfirmedHost } from "./lib/db-target";

async function main() {
  requireConfirmedHost("db:precheck");
  const db = new PrismaClient();
  try {
    const findings = await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        return precheckData(tx);
      },
      { timeout: 60_000 },
    );
    for (const { check, rows } of findings) console.log(`${rows === 0 ? "  ok" : "FALLA"}  ${rows}  ${check}`);
    const bad = findings.filter((finding) => finding.rows > 0);
    console.log(bad.length === 0 ? "\nSe puede migrar." : `\n${bad.length} comprobación(es) con filas: corregirlas antes de migrar.`);
    return bad.length === 0 ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error("db:precheck falló:", error instanceof Error ? error.message : "error");
    process.exit(2);
  },
);
