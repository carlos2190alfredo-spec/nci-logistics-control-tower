import { randomUUID } from "node:crypto";
import { CopyObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const alerts: string[] = [];
const delivered: string[] = [];
let failNext = 0;
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  sendMail: vi.fn(async (opts: { subject: string }) => {
    alerts.push(opts.subject);
  }),
  trySendMail: vi.fn(async (opts: { to: string }) => {
    delivered.push(opts.to);
    if (failNext > 0) {
      failNext -= 1;
      return { ok: false as const, code: "ECONNECTION", message: "SMTP caído" };
    }
    return { ok: true as const };
  }),
}));

import { raiseAlert, resolveAlert } from "@/lib/observability/alerts";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { hashToken } from "@/lib/server/crypto";
import { publishPromotedDocument } from "@/lib/server/cron-maintenance";
import { generateEmailVerifyToken, verifyEmailToken } from "@/lib/server/email-verification";
import { promoteFile, quarantineUpload, scanFile } from "@/lib/server/file-pipeline";
import { alertIfBackupStale } from "@/lib/server/backup-freshness";
import { retryFailedEmails } from "@/lib/server/mail-retry";
import { getStorageBucket, getStorageClient } from "@/lib/server/storage";
import { connectTestDb } from "./helpers/db";
import { interleave } from "./helpers/interleave";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/** Lote 8: INT-01, INT-12, INT-13, CR-04 y SEG-12 con PostgreSQL y MinIO reales; el correo se sustituye. */
const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
let tripId: string;
const userIds: string[] = [];
const alertKey = `zz-db.${randomUUID()}`;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "ZZ-OPS",
        status: "IN_TRANSIT", origin: "Colón", destination: "Balboa", scheduledAt: new Date(),
      },
    })
  ).id;
});

beforeEach(() => {
  alerts.length = 0;
  delivered.length = 0;
  failNext = 0;
});

afterAll(async () => {
  await db.operationalAlert.deleteMany({ where: { dedupeKey: alertKey } });
  await db.fileAttachment.deleteMany({ where: { tenantId: tenant.id } });
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("alertas que vuelven a avisar (INT-01)", () => {
  it("activar, resolver y activar manda dos correos; repetir sin resolver, no", async () => {
    const alert = { severity: "P0" as const, source: "health", title: "Base caída", description: "x", dedupeKey: alertKey };
    await raiseAlert(alert);
    await raiseAlert(alert);
    expect(alerts).toHaveLength(1);
    await resolveAlert(alertKey);
    await raiseAlert(alert);
    expect(alerts).toHaveLength(2);
  });
});

describe("reintento de correos (INT-12)", () => {
  const notify = (to: string) =>
    sendLocalNotification({ tenantId: tenant.id, channel: "EMAIL", recipient: to, subject: "Aviso", body: "Cuerpo" });
  const sends = (to: string) => delivered.filter((value) => value === to).length;
  const statusOf = async (to: string) =>
    db.notificationDelivery.findFirstOrThrow({ where: { tenantId: tenant.id, recipient: to }, select: { status: true, sentAt: true } });

  it("si el SMTP falla una vez, el aviso sale después y una sola vez, aunque dos tareas corran a la vez", async () => {
    failNext = 1;
    await notify("una-vez@example.com");
    expect((await statusOf("una-vez@example.com")).status).toBe("FAILED");
    await Promise.all([retryFailedEmails(), retryFailedEmails()]);
    await retryFailedEmails();
    expect(sends("una-vez@example.com")).toBe(2);
    expect(await statusOf("una-vez@example.com")).toMatchObject({ status: "SENT", sentAt: expect.any(Date) });
  });

  it("deja de insistir a los tres intentos y no reintenta lo de hace más de tres días", async () => {
    failNext = 99;
    await notify("siempre@example.com");
    for (let run = 0; run < 5; run += 1) await retryFailedEmails();
    expect(sends("siempre@example.com")).toBe(3);

    await notify("viejo@example.com");
    await db.notificationDelivery.updateMany({
      where: { tenantId: tenant.id, recipient: "viejo@example.com" },
      data: { createdAt: new Date(Date.now() - 4 * 86_400_000) },
    });
    failNext = 0;
    await retryFailedEmails();
    expect(sends("viejo@example.com")).toBe(1);
  });
});

describe("archivos (CR-04, INT-13)", () => {
  const upload = (label: string) =>
    quarantineUpload({
      tenantId: tenant.id, tripId, filename: `${label}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 prueba"),
      targetKey: `tenants/${tenant.slug}/trips/ZZ-OPS/evidence/${Date.now()}-${label}.pdf`,
    });

  it("si falla la última escritura, la siguiente corrida puede terminar de publicar el archivo", async () => {
    const { fileAttachmentId } = await upload("reanudar");
    await scanFile(fileAttachmentId, {
      antivirus: { ping: async () => true, scan: async () => ({ verdict: "CLEAN" as const, detail: "OK" }) },
    });
    // La última escritura falla de verdad: un disparador temporal rechaza el paso a AVAILABLE.
    await db.$executeRawUnsafe(
      `CREATE FUNCTION zz_cut() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'se cortó'; END $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER zz_cut BEFORE UPDATE ON file_attachments FOR EACH ROW WHEN (NEW.status = 'AVAILABLE') EXECUTE FUNCTION zz_cut()`,
    );
    try {
      await expect(promoteFile(fileAttachmentId)).rejects.toThrow("se cortó");
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS zz_cut ON file_attachments`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS zz_cut()`);
    }
    await promoteFile(fileAttachmentId);
    expect((await db.fileAttachment.findUniqueOrThrow({ where: { id: fileAttachmentId } })).status).toBe("AVAILABLE");
  });

  it("termina de publicar un archivo que quedó copiado y sin anotar", async () => {
    const { fileAttachmentId } = await upload("copiado");
    await scanFile(fileAttachmentId, {
      antivirus: { ping: async () => true, scan: async () => ({ verdict: "CLEAN" as const, detail: "OK" }) },
    });
    const { quarantineKey } = await db.fileAttachment.findUniqueOrThrow({ where: { id: fileAttachmentId } });
    const bucket = getStorageBucket();
    const key = quarantineKey.replace("quarantine/", "");
    await getStorageClient().send(new CopyObjectCommand({ Bucket: bucket, CopySource: `${bucket}/${quarantineKey}`, Key: key }));
    await getStorageClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: quarantineKey }));
    expect(await promoteFile(fileAttachmentId)).toEqual({ objectKey: key });
  });

  it("dos mantenimientos a la vez crean un solo documento", async () => {
    const { fileAttachmentId } = await upload("unico");
    const objectKey = `tenants/${tenant.slug}/trips/ZZ-OPS/evidence/unico-${randomUUID()}.pdf`;
    await interleave(
      db,
      // Bloquea las inserciones (no las lecturas): las dos corridas llegan a «no existe» antes de poder crear.
      (tx) => tx.$executeRawUnsafe(`LOCK TABLE "documents" IN SHARE MODE`),
      () => Promise.all([publishPromotedDocument(fileAttachmentId, objectKey), publishPromotedDocument(fileAttachmentId, objectKey)]),
    );
    expect(await db.document.count({ where: { tenantId: tenant.id, objectKey } })).toBe(1);
  });
});

describe("token de verificación de correo (SEG-12)", () => {
  it("se guarda solo su huella y la huella no sirve como enlace", async () => {
    const user = await createTestUser(db, "verificar");
    userIds.push(user.id);
    await db.user.update({ where: { id: user.id }, data: { emailVerified: false } });
    const token = await generateEmailVerifyToken(user.id);
    const stored = (await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerifyToken;
    expect(stored).toBe(hashToken(token));
    expect(await verifyEmailToken(stored!)).toMatchObject({ ok: false });
    expect(await verifyEmailToken(token)).toMatchObject({ ok: true });
  });
});

describe("respaldo que deja de correr (INT-08)", () => {
  it("no avisa si nunca hubo uno ni con uno reciente; sí cuando pasa de la pérdida máxima", async () => {
    await db.jobRun.deleteMany({ where: { jobName: "backup:scheduled" } });
    await db.operationalAlert.deleteMany({ where: { dedupeKey: "backup.stale" } });
    const active = () => db.operationalAlert.count({ where: { dedupeKey: "backup.stale", status: "ACTIVE" } });
    const startedAt = new Date("2026-12-13T07:00:00.000Z");
    const after = (hours: number) => new Date(startedAt.getTime() + hours * 3_600_000);

    await alertIfBackupStale(after(100));
    expect(await active()).toBe(0);
    await db.jobRun.create({ data: { jobName: "backup:scheduled", status: "SUCCESS", startedAt } });
    await alertIfBackupStale(after(2));
    expect(await active()).toBe(0);
    await alertIfBackupStale(after(27));
    expect(await active()).toBe(1);
    await db.jobRun.deleteMany({ where: { jobName: "backup:scheduled" } });
  });
});
