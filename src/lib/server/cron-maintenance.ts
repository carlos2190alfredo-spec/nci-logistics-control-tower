import type { Prisma } from "@/generated/prisma";
import { EVIDENCE_DOCUMENT_VISIBILITY } from "@/lib/domain/proof-evidence";
import type { HealthSummary, ServiceStatus } from "@/lib/observability/health";
import { runHealthChecks } from "@/lib/observability/health";
import { raiseAlert, resolveAlert, type AlertInput } from "@/lib/observability/alerts";
import { alertIfBackupStale } from "@/lib/server/backup-freshness";
import { sendExpiryReminders, type ReminderSummary } from "@/lib/server/expiry-reminders";
import { getDb } from "@/lib/server/db";
import { retryFailedEmails, type MailRetrySummary } from "@/lib/server/mail-retry";
import { getAntivirusProvider, type AntivirusProvider } from "@/lib/server/antivirus";
import { FilePipelineError, promoteFile, rejectFile, scanFile, type PipelineDeps } from "@/lib/server/file-pipeline";
import { CDR_IMAGE_MIME_TYPES, isCdrImageMime, isCdrReleaseEnabled } from "@/lib/server/image-cdr";
import { logger } from "@/lib/server/logger";
import { positionRetentionCutoff } from "@/lib/domain/driver-position";
import { liveLocationPurgeCutoff } from "@/lib/domain/live-location";
import { pruneExpiredRateLimits } from "@/lib/server/rate-limit";

/**
 * Mantenimiento diario invocado por Vercel Cron (`/api/internal/cron/maintenance`).
 *
 * Vercel no tiene procesos en segundo plano, asi que lo que antes dependia de "llamado
 * ocasionalmente" vive aqui:
 *  1. Reescanear archivos que quedaron en cuarentena porque el antivirus no estaba disponible.
 *  2. Purgar buckets de rate limit, recibos offline, desafíos de segundo factor y demás registros vencidos.
 *  3. Ejecutar los health checks y levantar/resolver la alerta operativa.
 *  4. Reintentar los correos que no salieron.
 *  5. Avisar si el último respaldo programado correcto es demasiado viejo.
 *  6. Enviar los recordatorios de vencimientos a las empresas que los encendieron.
 *
 * Si alguna tarea falla se levanta una alerta; la siguiente corrida sin fallos la cierra.
 *
 * Cada tarea es independiente: una falla se registra, se reporta en el resumen y no impide
 * que corran las demas. El resumen solo contiene conteos y estados (nunca datos de negocio).
 */

/** Un archivo reciente puede estar escaneandose en la peticion original: esperar antes de reintentar. */
export const RESCAN_MIN_AGE_MS = 10 * 60 * 1000;
/** Pasado este tiempo se deja de reintentar automaticamente (queda en cuarentena y se contabiliza). */
export const RESCAN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Maximo de archivos por ejecucion; el resto se atiende en la siguiente corrida. */
export const RESCAN_BATCH_SIZE = 25;
/** No se inician reescaneos nuevos despues de este tiempo desde el inicio de la tarea. */
export const RESCAN_TIME_BUDGET_MS = 15_000;

export const HEALTH_ALERT_DEDUPE_KEY = "health.unhealthy";
export const MAINTENANCE_ALERT_DEDUPE_KEY = "maintenance.failed";

/**
 * Margen antes de borrar una fila de `mfa_challenges` (ADR-078). La constancia de identidad vale
 * `RECENT_IDENTITY_MINUTES` (15 min); pasado un día ya no decide nada. La historia queda en `audit_logs`.
 */
export const MFA_CHALLENGE_RETENTION_MS = 24 * 60 * 60 * 1000;

export type RescanSummary = {
  /** Archivos elegibles en total (pueden ser mas que el lote de esta corrida). */
  eligible: number;
  attempted: number;
  promoted: number;
  rejected: number;
  /** El escaneo no dio veredicto (gateway con error): siguen pendientes para la proxima corrida. */
  stillPending: number;
  failed: number;
  /** Elegibles que no se intentaron (fuera del lote, sin antivirus o sin tiempo). */
  skipped: number;
  /** Pendientes mas viejos que `RESCAN_MAX_AGE_MS`: requieren revision manual. */
  abandoned: number;
};

export type PruneSummary = {
  /** `null` indica que esa purga fallo. */
  rateLimitBuckets: number | null;
  offlineReceipts: number | null;
  syncReceipts: number | null;
  /** Posiciones del conductor pasado su plazo de retención (ADR-044). */
  tripPositions?: number | null;
  /** Puntos de ubicación en vivo pasados los días de retención (ADR-073). */
  livePositions?: number | null;
  /** Enlaces de seguimiento vencidos o revocados hace más de 30 días (ADR-043). */
  trackingLinks?: number | null;
  /** Desafíos de llaves de acceso ya vencidos (ADR-074). */
  passkeyChallenges?: number | null;
  /** Constancias de identidad y desafíos de segundo factor de hace más de un día (ADR-078). */
  mfaChallenges?: number | null;
};

export type HealthTaskSummary = {
  status: ServiceStatus;
  alertRaised: boolean;
  alertResolved: boolean;
};

export type MaintenanceSummary = {
  ok: boolean;
  failedTasks: string[];
  rescan: RescanSummary | null;
  prune: PruneSummary;
  health: HealthTaskSummary | null;
  /** Reintento de correos fallidos (INT-12). */
  mail: MailRetrySummary | null;
  /** Recordatorios de vencimientos; `null` si la tarea falló. */
  reminders?: ReminderSummary | null;
};

const TASK_LABEL: Record<string, string> = {
  rescan: "revisión de archivos pendientes",
  prune: "limpieza de registros vencidos",
  health: "chequeo de salud",
  mail: "reintento de correos",
  backup: "control de respaldos",
  reminders: "recordatorios de vencimientos",
};

/** Levanta la alerta si alguna tarea falló y la cierra cuando todas vuelven a salir bien. */
export async function alertMaintenance(failedTasks: readonly string[]): Promise<void> {
  if (failedTasks.length === 0) {
    await resolveAlert(MAINTENANCE_ALERT_DEDUPE_KEY);
    return;
  }
  const names = failedTasks.map((task) => TASK_LABEL[task] ?? task).join(", ");
  await raiseAlert({
    severity: "P1",
    source: "maintenance",
    title: `El mantenimiento diario falló: ${names}`,
    description: `Tareas con falla: ${names}. El detalle está en los registros del servidor (maintenance.task.failed).`,
    dedupeKey: MAINTENANCE_ALERT_DEDUPE_KEY,
    metadata: { failedTasks },
  });
}

/** Ventana de antiguedad de los archivos a reescanear respecto a `now`. */
export function rescanWindow(now: Date) {
  return {
    olderThan: new Date(now.getTime() - RESCAN_MIN_AGE_MS),
    newerThan: new Date(now.getTime() - RESCAN_MAX_AGE_MS),
  };
}

/** Servicios cuya caida deja la plataforma inutilizable (P0 segun docs/ALERTING_POLICY.md). */
const P0_CHECKS = new Set(["postgresql", "prisma", "minio", "storage"]);

/**
 * Construye la alerta operativa a partir del resumen de salud. Devuelve `null` si el estado
 * no es UNHEALTHY. No incluye mensajes de error crudos (pueden contener hosts internos):
 * solo nombres, estados y la remediacion estatica de cada chequeo.
 */
export function buildHealthAlert(summary: Pick<HealthSummary, "status" | "checks">): AlertInput | null {
  if (summary.status !== "UNHEALTHY") return null;

  const failing = summary.checks.filter((check) => check.status === "UNHEALTHY");
  if (failing.length === 0) return null;

  const names = failing.map((check) => check.name);
  const severity: AlertInput["severity"] = failing.some((check) => P0_CHECKS.has(check.name)) ? "P0" : "P1";

  return {
    severity,
    source: "health",
    title: `Servicios no saludables: ${names.join(", ")}`,
    description: [
      "El chequeo de salud diario detecto servicios criticos con falla.",
      ...failing.map((check) => `- ${check.name}: ${check.remediation ?? "sin remediación registrada"}`),
    ].join("\n"),
    dedupeKey: HEALTH_ALERT_DEDUPE_KEY,
    metadata: {
      checks: failing.map((check) => ({ name: check.name, status: check.status, durationMs: check.durationMs })),
    },
  };
}

type RescanOutcome = "promoted" | "rejected" | "pending";

/** Marca el recibo del upload (si existe) para que el chofer vea el resultado final. */
async function settleReceipt(fileAttachmentId: string, status: "COMPLETE" | "REJECTED") {
  await getDb().attachmentReceipt.updateMany({
    where: { fileAttachmentId, status: "PENDING_SCAN" },
    data: { status },
  });
}

/**
 * Crea el Document (INTERNAL, pendiente de revision) cuando el archivo se promueve tarde. En el flujo normal
 * el Document se crea justo despues de promover; si el escaneo quedo pendiente nunca se creo.
 * Todo se deriva de la fila FileAttachment (tenant, viaje) y se valida contra el tenant del viaje.
 */
export async function publishPromotedDocument(fileAttachmentId: string, objectKey: string) {
  const db = getDb();
  const attachment = await db.fileAttachment.findUnique({
    where: { id: fileAttachmentId },
    select: {
      tenantId: true,
      tripId: true,
      proofId: true,
      rejectedAt: true,
      filename: true,
      mimeType: true,
      sizeBytes: true,
      bucket: true,
      uploadedById: true,
    },
  });
  if (!attachment?.tripId) return;

  const trip = await db.trip.findFirst({
    where: { id: attachment.tripId, tenantId: attachment.tenantId },
    select: { customerAccountId: true },
  });
  if (!trip) return;

  // INT-13: dos corridas a la vez veían «no existe» y creaban dos. El candado es por objeto y dura la transacción.
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${objectKey}, 0))`;
    const existing = await tx.document.findFirst({
      where: { tenantId: attachment.tenantId, objectKey },
      select: { id: true },
    });
    if (existing) return;

    await tx.document.create({
      data: {
        tenantId: attachment.tenantId,
        customerAccountId: trip.customerAccountId,
        tripId: attachment.tripId,
        // CR-03: un archivo que operaciones rechazó mientras esperaba el análisis no vuelve a la prueba.
        proofId: attachment.rejectedAt ? null : attachment.proofId,
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        bucket: attachment.bucket,
        objectKey,
        // Evidencia del conductor: nace INTERNAL como en el flujo normal; solo
        // approveProofAction la publica al cliente.
        visibility: EVIDENCE_DOCUMENT_VISIBILITY,
        uploadedById: attachment.uploadedById,
      },
    });
  });
}

async function processStuckFile(fileAttachmentId: string, alreadyClean: boolean, deps: PipelineDeps): Promise<RescanOutcome> {
  if (!alreadyClean) {
    const result = await scanFile(fileAttachmentId, deps);
    if (result.verdict === "INFECTED") {
      await rejectFile(fileAttachmentId);
      await settleReceipt(fileAttachmentId, "REJECTED");
      return "rejected";
    }
    if (result.verdict !== "CLEAN") return "pending";
  }

  const { objectKey } = await promoteFile(fileAttachmentId);
  await publishPromotedDocument(fileAttachmentId, objectKey);
  await settleReceipt(fileAttachmentId, "COMPLETE");
  return "promoted";
}

/**
 * Reescanea archivos atascados: en QUARANTINE/PENDING_SCAN (antivirus caido o sin veredicto)
 * o en CLEAN sin promover (la copia a su ubicacion final fallo). Lote acotado, del mas viejo al
 * mas nuevo; un fallo en un archivo no detiene el lote. Si el antivirus no responde se corta
 * el lote (cada intento costaria varios segundos y todos fallarian igual).
 */
export async function rescanStuckFiles(
  now: Date = new Date(),
  timeBudgetMs: number = RESCAN_TIME_BUDGET_MS,
  deps: PipelineDeps = {},
): Promise<RescanSummary> {
  const db = getDb();
  const { olderThan, newerThan } = rescanWindow(now);
  const stuckWhere: Prisma.FileAttachmentWhereInput = {
    createdAt: { lt: olderThan, gt: newerThan },
    OR: [{ status: { in: ["QUARANTINE", "PENDING_SCAN"] } }, { status: "CLEAN", objectKey: null }],
  };
  const select = { id: true, status: true, mimeType: true } as const;
  // ADR-054: con la liberación por reconstrucción encendida, las imágenes van primero. Sin antivirus los PDF no
  // avanzan nunca y, del más viejo al más nuevo, llenarían el lote y dejarían las imágenes esperando.
  const cdrRelease = isCdrReleaseEnabled(deps.env ?? process.env);
  const findBatch = cdrRelease
    ? Promise.all([
        db.fileAttachment.findMany({
          where: { AND: [stuckWhere, { mimeType: { in: [...CDR_IMAGE_MIME_TYPES] } }] },
          orderBy: { createdAt: "asc" },
          take: RESCAN_BATCH_SIZE,
          select,
        }),
        db.fileAttachment.findMany({
          where: { AND: [stuckWhere, { mimeType: { notIn: [...CDR_IMAGE_MIME_TYPES] } }] },
          orderBy: { createdAt: "asc" },
          take: RESCAN_BATCH_SIZE,
          select,
        }),
      ]).then(([images, others]) => [...images, ...others].slice(0, RESCAN_BATCH_SIZE))
    : db.fileAttachment.findMany({ where: stuckWhere, orderBy: { createdAt: "asc" }, take: RESCAN_BATCH_SIZE, select });

  const [batch, eligible, abandoned] = await Promise.all([
    findBatch,
    db.fileAttachment.count({ where: stuckWhere }),
    db.fileAttachment.count({
      where: { status: { in: ["QUARANTINE", "PENDING_SCAN"] }, createdAt: { lte: newerThan } },
    }),
  ]);

  const summary: RescanSummary = {
    eligible,
    attempted: 0,
    promoted: 0,
    rejected: 0,
    stillPending: 0,
    failed: 0,
    skipped: 0,
    abandoned,
  };

  // Un solo ping por corrida: cada ping al gateway puede tardar hasta 5 s y, sin antivirus, cada imagen liberada por
  // reconstrucción haría el suyo y agotaría el presupuesto de 15 s con 2–3 imágenes.
  const antivirus = memoizePing(deps.antivirus ?? tryGetAntivirusProvider());
  const runDeps: PipelineDeps = antivirus ? { ...deps, antivirus } : deps;

  const startedAt = Date.now();
  let antivirusDown = false;
  let index = 0;
  for (; index < batch.length; index++) {
    if (Date.now() - startedAt > timeBudgetMs) break;
    const row = batch[index];

    // Sin antivirus, un archivo que no es imagen no puede avanzar: no se gasta otro intento en él.
    if (antivirusDown && !(row.status === "CLEAN" || isCdrImageMime(row.mimeType))) continue;

    try {
      const outcome = await processStuckFile(row.id, row.status === "CLEAN", runDeps);
      summary.attempted++;
      if (outcome === "promoted") summary.promoted++;
      else if (outcome === "rejected") summary.rejected++;
      else summary.stillPending++;
    } catch (error) {
      if (error instanceof FilePipelineError && error.code === "AV_UNAVAILABLE") {
        logger.warn("maintenance.rescan.av_unavailable", { service: "maintenance" });
        // Sin la liberación por reconstrucción se corta el lote (todos fallarían igual). Con ella, se siguen
        // atendiendo las imágenes del lote.
        if (!cdrRelease) break;
        antivirusDown = true;
        continue;
      }
      if (error instanceof FilePipelineError && error.code === "INVALID_STATE") {
        // Otro proceso lo atendio entre la consulta y el escaneo.
        continue;
      }
      summary.attempted++;
      summary.failed++;
      logger.error("maintenance.rescan.file_failed", {
        service: "maintenance",
        fileAttachmentId: row.id,
        safeMessage: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      });
    }
  }

  summary.skipped = Math.max(0, eligible - summary.attempted);
  if (abandoned > 0) {
    logger.warn("maintenance.rescan.abandoned_files", { service: "maintenance", abandoned });
  }
  return summary;
}

/** El proveedor configurado, o `null` si la configuración es inválida (cada `scanFile` lo reporta como antes). */
function tryGetAntivirusProvider(): AntivirusProvider | null {
  try {
    return getAntivirusProvider();
  } catch {
    return null;
  }
}

function memoizePing(provider: AntivirusProvider | null): AntivirusProvider | null {
  if (!provider) return null;
  let ping: Promise<boolean> | null = null;
  return {
    scan: (buffer) => provider.scan(buffer),
    ping: () => (ping ??= provider.ping().catch(() => false)),
  };
}

async function countOrNull(label: string, fn: () => Promise<number>): Promise<number | null> {
  try {
    return await fn();
  } catch (error) {
    logger.error("maintenance.prune.failed", {
      service: "maintenance",
      component: label,
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    return null;
  }
}

/** Purga registros con vencimiento propio que ninguna ruta limpiaba (crecen sin limite). */
export async function pruneExpiredRecords(now: Date = new Date()): Promise<PruneSummary> {
  const db = getDb();
  const mfaCutoff = new Date(now.getTime() - MFA_CHALLENGE_RETENTION_MS);
  const [rateLimitBuckets, offlineReceipts, syncReceipts, tripPositions, trackingLinks, passkeyChallenges, livePositions, mfaChallenges] = await Promise.all([
    countOrNull("rate_limit_buckets", () => pruneExpiredRateLimits()),
    countOrNull(
      "offline_command_receipts",
      async () => (await db.offlineCommandReceipt.deleteMany({ where: { expiresAt: { lt: now } } })).count,
    ),
    countOrNull(
      "sync_action_receipts",
      async () => (await db.syncActionReceipt.deleteMany({ where: { expiresAt: { lt: now } } })).count,
    ),
    // Minimización de datos personales (Ley 81): la posición se conserva solo POSITION_RETENTION_DAYS.
    countOrNull(
      "trip_status_positions",
      async () => (await db.tripStatusPosition.deleteMany({ where: { createdAt: { lt: positionRetentionCutoff(now) } } })).count,
    ),
    countOrNull(
      "tracking_links",
      async () => {
        const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        return (await db.trackingLink.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } })).count;
      },
    ),
    countOrNull("webauthn_challenges", async () => (await db.webauthnChallenge.deleteMany({ where: { expiresAt: { lt: now } } })).count),
    countOrNull(
      "trip_live_positions",
      async () => (await db.tripLivePosition.deleteMany({ where: { capturedAt: { lt: liveLocationPurgeCutoff(now) } } })).count,
    ),
    // Solo filas que ya no pueden autorizar nada: creadas, vencidas y (si se completaron) completadas antes del corte.
    countOrNull(
      "mfa_challenges",
      async () =>
        (
          await db.mfaChallenge.deleteMany({
            where: {
              createdAt: { lt: mfaCutoff },
              expiresAt: { lt: mfaCutoff },
              OR: [{ completedAt: null }, { completedAt: { lt: mfaCutoff } }],
            },
          })
        ).count,
    ),
  ]);
  return { rateLimitBuckets, offlineReceipts, syncReceipts, tripPositions, trackingLinks, passkeyChallenges, livePositions, mfaChallenges };
}

/** Ejecuta los health checks (datos frescos, sin cache) y levanta o resuelve la alerta. */
export async function checkHealthAndAlert(): Promise<HealthTaskSummary> {
  const summary = await runHealthChecks();
  const alert = buildHealthAlert(summary);

  if (alert) {
    await raiseAlert(alert);
    return { status: summary.status, alertRaised: true, alertResolved: false };
  }

  const alertResolved = await resolveAlert(HEALTH_ALERT_DEDUPE_KEY);
  return { status: summary.status, alertRaised: false, alertResolved };
}

async function guarded<T>(task: string, failedTasks: string[], fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    failedTasks.push(task);
    logger.error("maintenance.task.failed", {
      service: "maintenance",
      component: task,
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    return null;
  }
}

export async function runMaintenance(now: Date = new Date()): Promise<MaintenanceSummary> {
  const failedTasks: string[] = [];

  const rescan = await guarded("rescan", failedTasks, () => rescanStuckFiles(now));
  const prune = await pruneExpiredRecords(now);
  const health = await guarded("health", failedTasks, () => checkHealthAndAlert());
  const mail = await guarded("mail", failedTasks, () => retryFailedEmails(now));
  await guarded("backup", failedTasks, () => alertIfBackupStale(now));
  const reminders = await guarded("reminders", failedTasks, () => sendExpiryReminders(now));
  if (reminders?.failedTenants) failedTasks.push("reminders");

  if (Object.values(prune).some((value) => value === null)) failedTasks.push("prune");

  // Si ni la alerta se puede guardar, queda en los registros: la corrida ya sale como fallida.
  await guarded("alert", [], () => alertMaintenance(failedTasks));

  return { ok: failedTasks.length === 0, failedTasks, rescan, prune, health, mail, reminders };
}
