/**
 * Iguala Rentabilidad con las marcas «facturado» anteriores a ADR-081. Una sola vez, después de la migración.
 *
 * Por defecto SOLO LISTA, no escribe nada. `--apply` crea la línea «Tarifa base» de las marcas sin ingresos; las que
 * no cuadran solo se listan, para revisarlas una por una (anular la marca, corregir las líneas y volver a marcar).
 *   pnpm billing:backfill
 *   pnpm billing:backfill --apply                              # base local
 *   pnpm billing:backfill --apply --confirm-host=<host>        # cualquier otra (requiere aprobación del dueño)
 * Opcional: `--tenant=<slug>` para revisar una sola empresa.
 *
 * Contra la nube hay que exportar DATABASE_URL y APP_ENV; lo exportado manda sobre `.env.local`.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

import { PrismaClient } from "../src/generated/prisma";
import { formatMinor } from "../src/lib/finance/billing";
import { backfillBillingLines } from "./lib/billing-backfill";

const flag = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const hostOf = (url: string | undefined) => {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "";
  }
};

async function main() {
  const apply = process.argv.includes("--apply");
  const tenantSlug = flag("tenant");
  const databaseHost = hostOf(process.env.DATABASE_URL);
  console.log(`Base: ${databaseHost || "desconocida"} · ${apply ? "CREAR líneas" : "solo listar"}${tenantSlug ? ` · empresa ${tenantSlug}` : ""}`);

  if (apply && !["localhost", "127.0.0.1", "postgres"].includes(databaseHost) && flag("confirm-host") !== databaseHost) {
    throw new Error(`--apply fuera de la base local exige --confirm-host=${databaseHost}`);
  }

  const db = new PrismaClient();
  try {
    const { checked, matching, missing, mismatched } = await backfillBillingLines(db, { apply, tenantSlug });
    console.log(
      `Marcas: ${checked} · cuadran: ${matching} · sin ingresos ${apply ? "(línea creada)" : "(se crearía la línea)"}: ${missing.length} · para revisar: ${mismatched.length}`,
    );
    for (const m of missing) console.log(`  ${apply ? "creada " : "faltaba"}  ${m.tenantSlug}  ${m.reference}  ${formatMinor(m.markedMinor)}`);
    for (const m of mismatched) {
      console.log(`  revisar  ${m.tenantSlug}  ${m.reference}  marcado ${formatMinor(m.markedMinor)}  líneas ${formatMinor(m.linesMinor)}  diferencia ${formatMinor(m.linesMinor - m.markedMinor)}`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
