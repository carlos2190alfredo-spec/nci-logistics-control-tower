import { NextResponse } from "next/server";
import type { TenantRole } from "@/generated/prisma";
import { getRolesForPermission, type TenantPermission } from "@/lib/domain/tenant-permissions";
import { getApiSessionUser, resolveTenantAccess } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";

/**
 * Acceso a un tenant para endpoints que consume `fetch` (ADR-066, COD-08): misma regla que `requireTenantRole`
 * (tenant ACTIVE, membresía activa, rol y MFA), pero sin redirecciones. Sin sesión responde 401 JSON para que la
 * cola sin conexión diga «inicie sesión» en vez de recibir el HTML de /login y reintentar para siempre.
 */
export async function getApiTenantAccess(tenantSlug: string, roles: TenantRole[]) {
  const user = await getApiSessionUser();
  if (!user) return { ok: false as const, response: denied("AUTH_REQUIRED", 401) };
  const access = await resolveTenantAccess(user.id, tenantSlug, roles);
  if (!access.ok) return { ok: false as const, response: denied("ACCESS_DENIED", 403) };
  return { ok: true as const, user, tenant: access.tenant, membership: access.membership };
}

/** Como `requireTenantPermission`, para endpoints: el rol sale de la matriz (AUTZ-07). */
export function getApiTenantPermission(tenantSlug: string, permission: TenantPermission) {
  return getApiTenantAccess(tenantSlug, getRolesForPermission(permission));
}

/** Como `requireTenantPerson`, para endpoints: cualquier persona vinculada a la empresa (equipo o portal). */
export async function getApiTenantUser(tenantSlug: string) {
  const user = await getApiSessionUser();
  if (!user) return { ok: false as const, response: denied("AUTH_REQUIRED", 401) };
  const db = getDb();
  const tenant = await db.tenant.findFirst({ where: { slug: tenantSlug, status: "ACTIVE" }, select: { id: true } });
  if (!tenant) return { ok: false as const, response: denied("ACCESS_DENIED", 403) };
  const own = { tenantId: tenant.id, userId: user.id, active: true };
  const membership = await db.tenantMembership.findFirst({ where: own, select: { role: true } });
  // Al equipo se le exige lo mismo que en sus pantallas (segundo factor).
  const allowed = membership
    ? (await resolveTenantAccess(user.id, tenantSlug, [membership.role])).ok
    : Boolean(await db.customerMembership.findFirst({ where: own, select: { id: true } }));
  if (!allowed) return { ok: false as const, response: denied("ACCESS_DENIED", 403) };
  return { ok: true as const, user, tenant };
}

function denied(code: "AUTH_REQUIRED" | "ACCESS_DENIED", status: 401 | 403) {
  return NextResponse.json({ error: ErrorCodes[code], message: errorMessages[ErrorCodes[code]] }, { status });
}
