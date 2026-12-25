import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";

type AuditInput = {
  tenantId?: string | null;
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  supportSessionId?: string | null;
};

/** Valores que nunca se copian a la auditoría (SEG-12): la firma del receptor es un dato personal y pesado. */
const OMITTED_KEYS = new Set(["signatureSvg"]);

function toAuditJson(value: unknown) {
  return value === undefined
    ? undefined
    : JSON.parse(JSON.stringify(value, (key, item) => (OMITTED_KEYS.has(key) && item ? "[omitido]" : item)));
}

/** Cliente con el que se escribe la fila: el global o la transacción del cambio que se está registrando. */
type AuditClient = Pick<ReturnType<typeof getDb>, "auditLog">;

/**
 * Deja constancia de una acción. Cuando acompaña un cambio de datos hay que pasar la transacción de ese cambio
 * (`audit(entrada, tx)`): si la constancia no se puede escribir, el cambio se revierte y no queda sin rastro.
 * Sin `tx` solo para lo que no tiene cambio que revertir (intentos rechazados) o para las excepciones listadas,
 * con su motivo, en `audit-transaction.test.ts`. Dentro de una transacción no se usa el cliente global (el pooler
 * trabaja con `connection_limit=1`).
 */
export async function audit(input: AuditInput, tx: AuditClient = getDb()) {
  await tx.auditLog.create({
    data: {
      tenantId: input.tenantId ?? null,
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId ?? null,
      before: toAuditJson(input.before),
      after: toAuditJson(input.after),
      supportSessionId: input.supportSessionId ?? null,
    },
  });
}

/**
 * Solo para cortes que la persona hace sobre lo SUYO (cerrar o revocar sus sesiones, retirar su consentimiento,
 * pausar o dejar de compartir su ubicación). El corte ya está hecho y no se revierte ni falla porque no se pueda
 * escribir la constancia: poder cortar el acceso vale más. El fallo queda en el log. Los usos permitidos están
 * enumerados en `audit-transaction.test.ts`.
 */
export async function auditAccessCut(input: AuditInput) {
  try {
    await audit(input);
  } catch (error) {
    logger.error("audit of access cut failed", {
      action: input.action,
      tenantId: input.tenantId ?? undefined,
      userId: input.actorId ?? undefined,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
}
