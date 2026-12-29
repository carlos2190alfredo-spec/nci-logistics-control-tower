/**
 * La actividad de una empresa (su registro de auditoría), con los filtros de la pantalla, que son también los de la
 * descarga. Toda consulta lleva el `tenantId` de la sesión verificada.
 */
import type { Prisma } from "@/generated/prisma";
import { requestedPeriod } from "@/lib/domain/trip-filters";
import { periodSearchParams, type ResolvedPeriod } from "@/lib/finance/period";
import { isUuid } from "@/lib/ids";
import { pageBounds } from "@/lib/pagination/parse";
import { getDb } from "@/lib/server/db";
import { auditActionLabel, UNKNOWN_ACTION_LABEL } from "@/lib/ui/audit-labels";

export const AUDIT_PAGE_SIZE = 50;

export type AuditFilters = { period: ResolvedPeriod; action: string | null; actorId: string | null; error?: string };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

export function parseAuditFilters(params: Params, now?: Date): AuditFilters {
  const period = requestedPeriod(params, now);
  const actor = first(params.persona);
  const error = period.error ?? (actor && !isUuid(actor) ? "No se reconoce la persona elegida." : undefined);
  return {
    period,
    action: first(params.accion).slice(0, 80) || null,
    actorId: actor && isUuid(actor) ? actor : null,
    ...(error ? { error } : {}),
  };
}

export function auditFilterParams(filters: AuditFilters): Record<string, string> {
  return {
    ...periodSearchParams(filters.period),
    ...(filters.action ? { accion: filters.action } : {}),
    ...(filters.actorId ? { persona: filters.actorId } : {}),
  };
}

export function auditLogWhere(tenantId: string, filters: AuditFilters): Prisma.AuditLogWhereInput {
  const { from, toExclusive } = filters.period;
  return {
    tenantId,
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(from || toExclusive ? { createdAt: { ...(from ? { gte: from } : {}), ...(toExclusive ? { lt: toExclusive } : {}) } } : {}),
  };
}

export const auditLogOrder = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.AuditLogOrderByWithRelationInput[];

/**
 * Quiénes aparecen. Los identificadores salen de filas ya acotadas a la empresa. El nombre lo cambia cada quien; el
 * correo identifica al autor. El del personal de la plataforma no se publica.
 */
export async function auditActors(actorIds: (string | null)[]) {
  const ids = [...new Set(actorIds.filter((id): id is string => Boolean(id)))];
  const users = ids.length
    ? await getDb().user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, platformRole: true } })
    : [];
  return {
    names: new Map(users.map((user) => [user.id, user.name])),
    emails: new Map(users.filter((user) => !user.platformRole).map((user) => [user.id, user.email])),
  };
}

export async function auditActorNames(actorIds: (string | null)[]) {
  return (await auditActors(actorIds)).names;
}

export async function getAuditLogPage(tenantId: string, filters: AuditFilters, requested: number) {
  const db = getDb();
  const where = auditLogWhere(tenantId, filters);
  const total = await db.auditLog.count({ where });
  const { skip, take, ...bounds } = pageBounds(total, requested, AUDIT_PAGE_SIZE);
  const logs = await db.auditLog.findMany({ where, orderBy: auditLogOrder, skip, take });
  return { logs, total, ...(await auditActors(logs.map((log) => log.actorId))), ...bounds };
}

/** Las acciones y las personas que de verdad aparecen en la actividad de la empresa. */
export async function getAuditFilterOptions(tenantId: string) {
  const db = getDb();
  const [actions, actors] = await Promise.all([
    db.auditLog.groupBy({ by: ["action"], where: { tenantId } }),
    db.auditLog.groupBy({ by: ["actorId"], where: { tenantId, actorId: { not: null } } }),
  ]);
  const names = await auditActorNames(actors.map((row) => row.actorId));
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, "es");
  return {
    // Sin etiqueta propia, todas se llamarían igual en la lista: no se ofrecen.
    actions: actions
      .map((row) => ({ value: row.action, label: auditActionLabel(row.action) }))
      .filter((option) => option.label !== UNKNOWN_ACTION_LABEL)
      .sort(byLabel),
    actors: [...names].map(([value, label]) => ({ value, label })).sort(byLabel),
  };
}
