// Sube, descarga y borra un PDF mínimo con el mismo código de almacenamiento de la app.
import { createHash } from "node:crypto";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedReadUrl, getStorageBucket, getStorageClient, uploadBuffer } from "../../src/lib/server/storage";

async function main() {
  const key = `pruebas/subida-${Date.now()}.pdf`;
  const buffer = Buffer.from("%PDF-1.4\n% prueba de subida a R2\n%%EOF\n");
  await uploadBuffer({ objectKey: key, body: buffer, contentType: "application/pdf" });
  const res = await fetch(await getSignedReadUrl(key));
  const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const ok = res.ok && hash(Buffer.from(await res.arrayBuffer())) === hash(buffer);
  await getStorageClient().send(new DeleteObjectCommand({ Bucket: getStorageBucket(), Key: key }));
  console.log(ok ? "SUBIDA Y DESCARGA OK (objeto de prueba borrado)" : `FALLO: HTTP ${res.status}`);
  if (!ok) process.exit(1);
}
void main();
