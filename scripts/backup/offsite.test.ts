import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { Readable as NodeReadable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { downloadBackup, readOffsiteConfig, uploadBackup, type OffsiteClient } from "./offsite";

const dirs: string[] = [];
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "nci-offsite-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const ENV = {
  BACKUP_OFFSITE_ENDPOINT: "https://cuenta.r2.example",
  BACKUP_OFFSITE_BUCKET: "respaldos",
  BACKUP_OFFSITE_ACCESS_KEY_ID: "id",
  BACKUP_OFFSITE_SECRET_ACCESS_KEY: "secreto",
};
const config = readOffsiteConfig(ENV)!;

/** Almacén en memoria; `corrupt` devuelve otro contenido al releer. */
function fakeStore(options: { corrupt?: string } = {}) {
  const objects = new Map<string, Buffer>();
  const order: string[] = [];
  const client: OffsiteClient = {
    async send(command) {
      const input = command.input as { Key: string; Body?: Readable };
      if (command.constructor.name === "PutObjectCommand") {
        const chunks: Buffer[] = [];
        for await (const chunk of input.Body!) chunks.push(Buffer.from(chunk as Buffer));
        objects.set(input.Key, Buffer.concat(chunks));
        order.push(input.Key);
        return {};
      }
      const stored = objects.get(input.Key);
      if (!stored) throw new Error("NoSuchKey");
      return { Body: NodeReadable.from([options.corrupt && input.Key.endsWith(options.corrupt) ? Buffer.from("otra cosa") : stored]) };
    },
  };
  return { client, objects, order };
}

async function backupDir() {
  const dir = await tempDir();
  await writeFile(join(dir, "postgres.sql.enc"), "cifrado-base");
  await writeFile(join(dir, "minio.tar.enc"), "cifrado-archivos");
  // Un resto en claro que nunca debe salir del equipo.
  await writeFile(join(dir, "postgres.sql"), "datos en claro");
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({ version: "1.0", entries: [{ filename: "postgres.sql.enc" }, { filename: "minio.tar.enc" }] }),
  );
  return dir;
}

describe("copia externa del respaldo (INT-08)", () => {
  it("sube solo lo que declara el manifiesto, lo relee y deja el manifiesto para el final", async () => {
    const store = fakeStore();
    expect(await uploadBackup(await backupDir(), "scheduled-x", config, store.client)).toEqual({ files: 3 });
    expect(store.order).toEqual(["scheduled-x/postgres.sql.enc", "scheduled-x/minio.tar.enc", "scheduled-x/manifest.json"]);
  });

  it("falla si lo releído no coincide", async () => {
    const store = fakeStore({ corrupt: "minio.tar.enc" });
    await expect(uploadBackup(await backupDir(), "scheduled-x", config, store.client)).rejects.toThrow("no coincide");
  });

  it("descarga una copia completa para restaurarla", async () => {
    const store = fakeStore();
    await uploadBackup(await backupDir(), "scheduled-x", config, store.client);
    const target = await tempDir();
    await downloadBackup("scheduled-x", target, config, store.client);
    expect((await readdir(target)).sort()).toEqual(["manifest.json", "minio.tar.enc", "postgres.sql.enc"]);
    expect(await readFile(join(target, "postgres.sql.enc"), "utf8")).toBe("cifrado-base");
  });

  it("no escribe fuera de la carpeta aunque el manifiesto remoto lo pida", async () => {
    const store = fakeStore();
    store.objects.set("scheduled-x/manifest.json", Buffer.from(JSON.stringify({ version: "1.0", entries: [{ filename: "../fuera" }] })));
    await expect(downloadBackup("scheduled-x", await tempDir(), config, store.client)).rejects.toThrow("Nombre no válido");
  });

  it("sin variables no hay copia externa; a medias es un error", () => {
    expect(readOffsiteConfig({})).toBeNull();
    expect(() => readOffsiteConfig({ BACKUP_OFFSITE_BUCKET: "respaldos" })).toThrow("BACKUP_OFFSITE_ENDPOINT");
    expect(() => readOffsiteConfig({ ...ENV, BACKUP_OFFSITE_ENDPOINT: "http://cuenta.r2.example" })).toThrow("https");
    expect(readOffsiteConfig({ ...ENV, BACKUP_OFFSITE_ENDPOINT: "http://localhost:9000" })?.endpoint).toBe("http://localhost:9000");
  });
});
