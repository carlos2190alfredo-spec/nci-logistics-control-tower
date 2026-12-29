"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole, requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requiredEmail } from "@/lib/server/form-schemas";
import { logger } from "@/lib/server/logger";
import { resetMfaWithin, sendMfaResetNotice } from "@/lib/server/mfa-reset";
import { evaluateCompanyMfaReset, MFA_RESET_MESSAGES } from "@/lib/server/mfa-reset-rules";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

const NOT_FOUND = "No se encontró a esa persona.";
const NOTHING_TO_RESET = "Esa persona no tiene la verificación en dos pasos activada.";
const DONE = "Listo. Se cerraron sus sesiones; al entrar con su contraseña podrá registrar el teléfono nuevo.";
const TOO_MANY = "Demasiados reinicios seguidos. Espere unos minutos.";

/** Una sesión de administración robada no puede dejar sin segundo factor a toda la plantilla de golpe. */
async function tooManyResets(actorId: string) {
  const rate = await enforceRateLimit({ scope: "auth.mfa.reset", key: actorId, limit: 10, windowSeconds: 3600 });
  if (!rate.allowed) logger.warn("mfa reset rate limited", { userId: actorId });
  return !rate.allowed;
}

const TARGET = {
  select: {
    id: true,
    email: true,
    platformRole: true,
    tenantMemberships: { select: { tenantId: true, role: true } },
    customerMemberships: { select: { tenantId: true } },
  },
} as const;

type Access = Awaited<ReturnType<typeof requireTenantPermission>>;

/** `portal`: la persona es usuaria del portal de un cliente; si no, del equipo de la empresa. El llamador ya autorizó. */
async function resetForCompany(tenantSlug: string, access: Access, rawMembershipId: unknown, portal: boolean): Promise<ActionResult> {
  const { user, tenant, membership } = access;
  const id = toRecordId(rawMembershipId);
  const db = getDb();
  // La membresía tiene que ser de ESTA empresa: con un identificador ajeno no hay persona.
  const row = portal
    ? await db.customerMembership.findFirst({ where: { id, tenantId: tenant.id }, select: { user: TARGET } })
    : await db.tenantMembership.findFirst({ where: { id, tenantId: tenant.id }, select: { user: TARGET } });
  if (!row) return actionError(NOT_FOUND);
  const target = row.user;

  const denial = evaluateCompanyMfaReset({
    actor: { userId: user.id, role: membership.role },
    tenantId: tenant.id,
    target: {
      userId: target.id,
      platformRole: target.platformRole,
      teamMemberships: target.tenantMemberships,
      customerMemberships: target.customerMemberships,
    },
  });
  if (denial) {
    logger.security("mfa reset denied", { service: "mfa-reset", tenantId: tenant.id, userId: user.id, role: membership.role, outcome: denial });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "mfa.reset_denied",
      entity: "User",
      entityId: target.id,
      after: { code: denial },
    });
    return actionError(MFA_RESET_MESSAGES[denial]);
  }
  if (await tooManyResets(user.id)) return actionError(TOO_MANY);

  const done = await db.$transaction(async (tx) => {
    if (!(await resetMfaWithin(tx, target.id))) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "mfa.reset_by_company",
      entity: "User",
      entityId: target.id,
      after: { email: target.email },
    }, tx);
    return true;
  });
  if (!done) return actionError(NOTHING_TO_RESET);

  await sendMfaResetNotice(target.email, `La administración de ${tenant.name}`);
  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk(DONE);
}

export async function resetTeamMemberMfaAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const access = await requireTenantPermission(tenantSlug, "tenant.users.manage");
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  return resetForCompany(tenantSlug, access, formData.get("membershipId"), false);
}

export async function resetPortalUserMfaAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const access = await requireTenantPermission(tenantSlug, "tenant.customers.portal");
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  return resetForCompany(tenantSlug, access, formData.get("membershipId"), true);
}

const platformSchema = z.object({ email: requiredEmail("el correo de la cuenta", 200) });

/** La plataforma reinicia el segundo factor de cualquier cuenta menos la propia, identificada por su correo. */
export async function resetMfaByPlatformAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const form = parseForm(platformSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });

  const db = getDb();
  const found = await db.user.findUnique({ where: { email: form.data.email.toLowerCase().trim() }, select: TARGET.select });
  if (!found) return actionError("No hay ninguna cuenta con ese correo.");
  if (found.id === user.id) return actionError(MFA_RESET_MESSAGES.SELF);
  if (await tooManyResets(user.id)) return actionError(TOO_MANY);

  // Cada empresa de la persona ve en su propia auditoría que se le reinició.
  const tenantIds = [...new Set([...found.tenantMemberships, ...found.customerMemberships].map((m) => m.tenantId))];
  const done = await db.$transaction(async (tx) => {
    if (!(await resetMfaWithin(tx, found.id))) return false;
    for (const tenantId of tenantIds.length ? tenantIds : [null]) {
      await audit({
        tenantId,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "mfa.reset_by_platform",
        entity: "User",
        entityId: found.id,
        after: { email: found.email },
      }, tx);
    }
    return true;
  });
  if (!done) return actionError(NOTHING_TO_RESET);

  await sendMfaResetNotice(found.email, "El soporte de NCI");
  revalidatePath("/platform", "layout");
  return actionOk(DONE);
}
