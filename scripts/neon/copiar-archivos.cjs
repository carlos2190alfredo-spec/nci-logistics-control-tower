/* eslint-disable @typescript-eslint/no-require-imports */
// Copia el bucket de Supabase a R2 (no borra nada) y verifica cada objeto por SHA-256.
// Uso: set -a; . ./.env.neon; set +a; node scripts/neon/copiar-archivos.cjs
const { createHash } = require("node:crypto");
const { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const e = process.env, bucket = "nci-lct-staging";
const cliente = (endpoint, region, id, secret) => new S3Client({ endpoint, region, forcePathStyle: true,
  requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  credentials: { accessKeyId: id, secretAccessKey: secret } });
const origen = cliente("https://khedaunvwzjduxmlufun.storage.supabase.co/storage/v1/s3", "us-east-1", e.SUPABASE_S3_ACCESS_KEY_ID, e.SUPABASE_S3_SECRET_ACCESS_KEY);
const destino = cliente(`https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, "auto", e.R2_APP_ACCESS_KEY_ID, e.R2_APP_SECRET_ACCESS_KEY);
const leer = async (c, Key) => { const r = await c.send(new GetObjectCommand({ Bucket: bucket, Key }));
  return { r, cuerpo: Buffer.from(await r.Body.transformToByteArray()) }; };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const listar = async (c) => { const claves = []; let token;
  do { const r = await c.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    claves.push(...(r.Contents ?? []).map((o) => o.Key)); token = r.NextContinuationToken; } while (token);
  return claves; };
(async () => {
  const claves = await listar(origen);
  for (const Key of claves) {
    const { r, cuerpo } = await leer(origen, Key);
    await destino.send(new PutObjectCommand({ Bucket: bucket, Key, Body: cuerpo, ContentType: r.ContentType, ContentDisposition: r.ContentDisposition }));
    if (sha((await leer(destino, Key)).cuerpo) !== sha(cuerpo)) throw new Error(`No coincide: ${Key}`);
    console.log("copiado y verificado:", Key.split("/").slice(-2).join("/"), cuerpo.length, "bytes", r.ContentType);
  }
  console.log(`origen ${claves.length} objetos, destino ${(await listar(destino)).length}`);
  require("node:fs").writeFileSync(process.argv[2], claves.sort().join("\n") + "\n");
})().catch((err) => { console.error("FALLO", err.name, err.message); process.exit(1); });
