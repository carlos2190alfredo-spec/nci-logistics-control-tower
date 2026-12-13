import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * Copia del respaldo fuera del equipo, en un almacén compatible con S3 (Cloudflare R2 u otro; INT-08, ADR-067).
 * Solo viajan los archivos cifrados que declara el manifiesto, más el manifiesto. Aquí no se borra nada del almacén:
 * la retención se configura como regla de ciclo de vida del propio bucket.
 */
export type OffsiteConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export type OffsiteClient = { send: (command: PutObjectCommand | GetObjectCommand) => Promise<unknown> };

const REQUIRED = [
  "BACKUP_OFFSITE_ENDPOINT",
  "BACKUP_OFFSITE_BUCKET",
  "BACKUP_OFFSITE_ACCESS_KEY_ID",
  "BACKUP_OFFSITE_SECRET_ACCESS_KEY",
] as const;

export function readOffsiteConfig(env: Record<string, string | undefined> = process.env): OffsiteConfig | null {
  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length === REQUIRED.length) return null;
  if (missing.length > 0) throw new Error(`Copia externa a medias: faltan ${missing.join(", ")}`);

  const endpoint = env.BACKUP_OFFSITE_ENDPOINT!.trim();
  const url = new URL(endpoint);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("BACKUP_OFFSITE_ENDPOINT debe usar https");
  }
  return {
    endpoint,
    region: env.BACKUP_OFFSITE_REGION?.trim() || "auto",
    bucket: env.BACKUP_OFFSITE_BUCKET!.trim(),
    accessKeyId: env.BACKUP_OFFSITE_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.BACKUP_OFFSITE_SECRET_ACCESS_KEY!.trim(),
  };
}

export function offsiteClient(config: OffsiteConfig): OffsiteClient {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return { send: (command) => client.send(command as PutObjectCommand) };
}

/** Un nombre simple: ni rutas ni «..». Lo que llega del almacén no decide dónde se escribe. */
function safeName(name: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name === "." || name === "..") throw new Error(`Nombre no válido: ${name}`);
  return name;
}

async function manifestFiles(backupDir: string): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(backupDir, "manifest.json"), "utf8")) as {
    entries?: { filename: string }[];
  };
  if (!manifest.entries?.length) throw new Error("El manifiesto no declara archivos");
  return manifest.entries.map((entry) => safeName(entry.filename));
}

async function sha256(stream: AsyncIterable<unknown>): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function read(client: OffsiteClient, bucket: string, key: string): Promise<Readable> {
  const response = (await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))) as { Body?: Readable };
  if (!response.Body) throw new Error(`El almacén no devolvió ${key}`);
  return response.Body;
}

export async function uploadBackup(
  backupDir: string,
  name: string,
  config: OffsiteConfig,
  client: OffsiteClient = offsiteClient(config),
): Promise<{ files: number }> {
  // El manifiesto va al final: su presencia indica que la copia está completa.
  const files = [...(await manifestFiles(backupDir)), "manifest.json"];
  for (const file of files) {
    const path = join(backupDir, file);
    const key = `${safeName(name)}/${file}`;
    const { size } = await stat(path);
    await client.send(
      new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: createReadStream(path), ContentLength: size }),
    );
    // Se relee y se compara: «subido» sin comprobar no es una copia.
    const [remote, local] = await Promise.all([sha256(await read(client, config.bucket, key)), sha256(createReadStream(path))]);
    if (remote !== local) throw new Error(`La copia externa de ${file} no coincide con el original`);
  }
  return { files: files.length };
}

export async function downloadBackup(
  name: string,
  targetDir: string,
  config: OffsiteConfig,
  client: OffsiteClient = offsiteClient(config),
): Promise<void> {
  await mkdir(targetDir, { recursive: true });
  const fetchFile = async (file: string) =>
    pipeline(await read(client, config.bucket, `${safeName(name)}/${file}`), createWriteStream(join(targetDir, file)));

  await fetchFile("manifest.json");
  for (const file of await manifestFiles(targetDir)) await fetchFile(file);
}
