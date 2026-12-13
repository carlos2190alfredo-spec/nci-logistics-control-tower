import { getDb } from "@/lib/server/db";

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

export async function audit(input: AuditInput) {
  const db = getDb();

  await db.auditLog.create({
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
