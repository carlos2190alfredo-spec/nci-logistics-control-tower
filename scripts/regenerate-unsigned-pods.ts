/**
 * Regenera los comprobantes de entrega que salieron sin la firma del receptor (PR #33 → #40). Una sola vez.
 *
 * Por defecto SOLO LISTA: lee la base y los PDF, no escribe nada. `--apply` regenera los «sin-firma», guardando antes
 * una copia `…-pod.sin-firma.pdf`.
 *   pnpm pod:regenerate
 *   pnpm pod:regenerate --apply                              # base local
 *   pnpm pod:regenerate --apply --confirm-host=<host de la base>   # cualquier otra (requiere aprobación del dueño)
 * Opcional: `--from=<ISO>` y `--to=<ISO>` cambian la ventana (por defecto, la del fallo).
 *
 * Contra la nube hay que exportar DATABASE_URL, APP_ENV, STORAGE_REGION y MINIO_*; lo exportado manda sobre `.env.local`.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { PrismaClient } from "../src/generated/prisma";
import { findApprovedPods, regeneratePod, UNSIGNED_POD_WINDOW, type PodStorage } from "../src/lib/server/pod-regeneration";
import { getStorageBucket, getStorageClient, uploadBuffer } from "../src/lib/server/storage";

const flag = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

function dateFlag(name: string, fallback: Date) {
  const value = flag(name);
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`--${name} no es una fecha válida: ${value}`);
  return date;
}

const hostOf = (url: string | undefined) => {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "";
  }
};

const storage: PodStorage = {
  async read(objectKey) {
    const response = await getStorageClient().send(new GetObjectCommand({ Bucket: getStorageBucket(), Key: objectKey }));
    return Buffer.from(await response.Body!.transformToByteArray());
  },
  write: (objectKey, body) => uploadBuffer({ objectKey, body, contentType: "application/pdf" }),
};

async function main() {
  const apply = process.argv.includes("--apply");
  const window = { from: dateFlag("from", UNSIGNED_POD_WINDOW.from), to: dateFlag("to", UNSIGNED_POD_WINDOW.to) };
  const databaseHost = hostOf(process.env.DATABASE_URL);
  const storageHost = hostOf(process.env.MINIO_ENDPOINT) || "localhost";
  console.log(`Base: ${databaseHost || "desconocida"} · Almacenamiento: ${storageHost}`);
  console.log(`Ventana: ${window.from.toISOString()} → ${window.to.toISOString()} · ${apply ? "REGENERAR" : "solo listar"}`);

  if (apply && !["localhost", "127.0.0.1", "postgres"].includes(databaseHost) && flag("confirm-host") !== databaseHost) {
    throw new Error(`--apply fuera de la base local exige --confirm-host=${databaseHost}`);
  }

  const db = new PrismaClient();
  try {
    const candidates = await findApprovedPods(db, storage, window);
    const count = (verdict: string) => candidates.filter((c) => c.verdict === verdict).length;
    console.log(
      `Aprobados: ${candidates.length} · sin firma: ${count("sin-firma")} · correctos: ${count("correcto")} · ` +
        `sin trazos: ${count("sin-trazos")} · ilegibles: ${count("ilegible")}`,
    );
    for (const c of candidates.filter((c) => c.verdict === "sin-firma" || c.verdict === "ilegible")) {
      console.log(`  ${c.verdict}  ${c.tenantSlug}  ${c.tripReference}  aprobado ${c.approvedAt.toISOString()}  viaje ${c.tripId}`);
    }

    let pending = count("ilegible");
    if (apply) {
      for (const c of candidates.filter((c) => c.verdict === "sin-firma")) {
        try {
          const result = await regeneratePod(db, storage, c);
          if (result.status !== "regenerado") pending += 1;
          console.log(`  ${result.status}  ${c.tenantSlug}  ${c.tripReference}`);
        } catch (error) {
          pending += 1;
          console.log(`  error  ${c.tenantSlug}  ${c.tripReference}: ${error instanceof Error ? error.message : "desconocido"}`);
        }
      }
    } else if (count("sin-firma") > 0) {
      console.log("No se escribió nada. Con --apply se regeneran los «sin-firma».");
    }
    if (pending > 0) {
      console.log(`Quedan ${pending} sin resolver.`);
      process.exitCode = 1;
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
