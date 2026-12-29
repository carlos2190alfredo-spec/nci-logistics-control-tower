/**
 * Lo que se creó desde una cuenta de propietario que pudo abrir otra persona (ADR-088): el soporte lo ve antes de
 * corregir el correo, porque cambiarlo no borra lo ya creado. Todo sale de la base filtrado por empresa. SIN
 * "use server": quien llama ya comprobó que es de la plataforma.
 */
import { getDb } from "@/lib/server/db";
import { auditActionLabel } from "@/lib/ui/audit-labels";
import { customerRoleLabel, tenantRoleLabel } from "@/lib/ui/status";

const REVIEWED_ACTIONS = [
  "user.create",
  "user.update",
  "invitation.create",
  "customer_user.create",
  "customer_user.reactivate",
  "integration.configure",
];
const LIMIT = 50;

export type OwnerAccountActivity = { id: string; label: string; detail: string; at: Date };

const text = (value: unknown, key: string): string => {
  const found = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
  return typeof found === "string" ? found : "";
};
const withRole = (who: string, role: string) => {
  const label = (tenantRoleLabel as Record<string, string>)[role] ?? (customerRoleLabel as Record<string, string>)[role];
  return label ? `${who} (${label})` : who;
};

/** Lo más reciente primero. Vacío si la cuenta nunca hizo nada (por ejemplo, si nunca entró). */
export async function listOwnerAccountActivity(tenantId: string, userId: string): Promise<OwnerAccountActivity[]> {
  const db = getDb();
  const [logs, accepted] = await Promise.all([
    db.auditLog.findMany({
      where: { tenantId, actorId: userId, action: { in: REVIEWED_ACTIONS } },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
      select: { id: true, action: true, entityId: true, after: true, createdAt: true },
    }),
    // Las invitaciones suyas que alguien ya usó: esas cuentas siguen dentro y no las anula el cambio de correo.
    db.userInvitation.findMany({
      where: { tenantId, invitedById: userId, usedAt: { not: null } },
      orderBy: { usedAt: "desc" },
      take: LIMIT,
      select: { id: true, email: true, role: true, usedAt: true },
    }),
  ]);

  const idsOf = (...actions: string[]) => logs.filter((log) => actions.includes(log.action)).flatMap((log) => log.entityId ?? []);
  const [members, portal, integrations] = await Promise.all([
    db.tenantMembership.findMany({
      where: { tenantId, id: { in: idsOf("user.update") } },
      select: { id: true, user: { select: { email: true } } },
    }),
    db.customerMembership.findMany({
      where: { tenantId, id: { in: idsOf("customer_user.create", "customer_user.reactivate") } },
      select: { id: true, user: { select: { email: true } }, customerAccount: { select: { name: true } } },
    }),
    db.tenantIntegration.findMany({
      where: { tenantId, id: { in: idsOf("integration.configure") } },
      select: { id: true, connector: { select: { name: true } } },
    }),
  ]);
  const memberEmail = new Map(members.map((row) => [row.id, row.user.email]));
  const portalAccess = new Map(portal.map((row) => [row.id, `${row.user.email} · ${row.customerAccount.name}`]));
  const integrationName = new Map(integrations.map((row) => [row.id, row.connector.name]));

  const detailOf = (log: (typeof logs)[number]): string => {
    const id = log.entityId ?? "";
    if (log.action === "integration.configure") return integrationName.get(id) ?? "";
    if (log.action === "user.update") return withRole(memberEmail.get(id) ?? "", text(log.after, "role"));
    if (log.action.startsWith("customer_user.")) return withRole(portalAccess.get(id) ?? "", text(log.after, "role"));
    return withRole(text(log.after, "email"), text(log.after, "role"));
  };

  return [
    ...logs.map((log) => ({ id: log.id, label: auditActionLabel(log.action), detail: detailOf(log), at: log.createdAt })),
    ...accepted.map((row) => ({ id: row.id, label: auditActionLabel("invitation.accept"), detail: withRole(row.email, row.role), at: row.usedAt! })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, LIMIT);
}
