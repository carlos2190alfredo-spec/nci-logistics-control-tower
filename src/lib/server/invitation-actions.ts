"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { appUrl } from "@/lib/server/app-url";
import { getDb } from "@/lib/server/db";
import { createOpaqueToken, hashToken } from "@/lib/server/crypto";
import type { ReauthMethods } from "@/lib/server/action-result";
import { requireTenantPermission } from "@/lib/server/auth";
import { toRecordId } from "@/lib/ids";
import { audit } from "@/lib/server/audit";
import { describeMailError, trySendMail } from "@/lib/server/mail";
import { invitationEmail } from "@/lib/server/email-templates";
import { logger } from "@/lib/server/logger";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { assertWithinPlanLimit, PlanLimitError } from "@/lib/server/plan-limits";
import { canGrantRole } from "@/lib/server/membership-rules";
import { INVITATION_TTL_HOURS, isInvitableRole } from "@/lib/server/invitation-rules";
import { consumeOnboardingMailQuota } from "@/lib/server/welcome-mail";
import { tenantRoleLabel } from "@/lib/ui/status";
import type { Prisma, TenantRole } from "@/generated/prisma";


const NOT_FOUND_MESSAGE = "Invitación no encontrada, vencida o ya utilizada.";

/** Envía el correo con el enlace. Devuelve `null` si salió, o el código del fallo (ya queda en el registro). */
async function sendInvitationEmail(input: {
  tenant: { id: string; name: string };
  email: string;
  role: TenantRole;
  invitedBy: string;
  token: string;
}): Promise<string | null> {
  try {
    const content = invitationEmail({
      tenantName: input.tenant.name,
      role: tenantRoleLabel[input.role] ?? input.role,
      invitedBy: input.invitedBy,
      inviteUrl: appUrl(`/invitacion/${encodeURIComponent(input.token)}`),
      expiresInHours: INVITATION_TTL_HOURS,
    });
    const result = await trySendMail(
      { to: input.email, subject: content.subject, text: content.text, html: content.html },
      { event: "invitation.email_failed", component: "invitations", tenantId: input.tenant.id },
    );
    return result.ok ? null : result.code;
  } catch (error) {
    // Falla al construir el enlace (URL publica sin configurar), no al enviar.
    const failure = describeMailError(error);
    logger.error("invitation.email_failed", {
      service: "mail",
      component: "invitations",
      tenantId: input.tenant.id,
      outcome: "FAILED",
      errorCode: failure.code,
      safeMessage: failure.message,
    });
    return failure.code;
  }
}

// Un solo destinatario valido: un valor como "a@x.com,b@y.com" se enviaria a ambos.
const invitationEmailSchema = z.string().trim().toLowerCase().email().max(200);

/** Codigos estables de rechazo: la UI los traduce (no se refleja texto arbitrario en la URL). */
export type InvitationErrorCode =
  | "ROLE_NOT_ALLOWED"
  | "INVALID_EMAIL"
  | "ALREADY_MEMBER"
  | "ALREADY_PENDING"
  | "RATE_LIMITED"
  | "REAUTH_REQUIRED"
  | "PLAN_LIMIT"
  | "NOT_FOUND";

/**
 * Va dentro de la transacción, después de `assertSeat` (que bloquea la empresa). Si mientras tanto el soporte corrigió
 * el correo de quien invita porque otra persona tenía esa cuenta, la invitación no se guarda.
 */
async function stopIfAccountChanged(tx: Prisma.TransactionClient, user: { id: string; email: string }) {
  if (!(await tx.user.findFirst({ where: { id: user.id, email: user.email }, select: { id: true } }))) redirect("/login");
}

export async function createInvitation(
  tenantSlug: string,
  email: string,
  role: TenantRole,
): Promise<
  { ok: true; warning?: string } | { ok: false; message: string; code: InvitationErrorCode; reauth?: ReauthMethods }
> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.invite");
  const identity = await requireRecentIdentity();
  if (identity) return { ok: false, code: "REAUTH_REQUIRED", message: identity.message, reauth: identity.reauth };

  if (!isInvitableRole(role) || !canGrantRole(membership.role, role)) {
    return { ok: false, code: "ROLE_NOT_ALLOWED", message: "Rol no permitido para invitación." };
  }

  const parsedEmail = invitationEmailSchema.safeParse(email);
  if (!parsedEmail.success) {
    return { ok: false, code: "INVALID_EMAIL", message: "Correo inválido." };
  }
  const normalizedEmail = parsedEmail.data;

  const db = getDb();

  const existingMember = await db.tenantMembership.findFirst({
    where: { tenantId: tenant.id, user: { email: normalizedEmail }, active: true },
  });
  if (existingMember) {
    return { ok: false, code: "ALREADY_MEMBER", message: "El usuario ya es miembro de esta empresa." };
  }

  const existingInvitation = await db.userInvitation.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email: normalizedEmail } },
  });
  if (existingInvitation && !existingInvitation.usedAt && existingInvitation.expiresAt > new Date()) {
    return { ok: false, code: "ALREADY_PENDING", message: "Ya existe una invitación pendiente para este correo." };
  }

  // AUTZ-06: sin cupo no se invita (una invitación ya enviada se puede aceptar siempre). Se comprueba antes de gastar
  // el cupo de correos y otra vez dentro de la transacción que la guarda, que es la que decide ante dos envíos.
  const assertSeat = (tx: Parameters<typeof assertWithinPlanLimit>[0]) =>
    assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "users", adding: 1, ignoreInvitationEmail: normalizedEmail });
  const planLimit = (error: unknown) => {
    if (!(error instanceof PlanLimitError)) throw error;
    return { ok: false as const, code: "PLAN_LIMIT" as const, message: error.message };
  };
  try {
    await db.$transaction(assertSeat);
  } catch (error) {
    return planLimit(error);
  }

  // Cada invitacion es un correo saliente desde el dominio de la plataforma: se limita por tenant.
  if (!(await consumeOnboardingMailQuota(tenant.id))) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: "Se alcanzó el límite de correos de alta por hora. Intente de nuevo más tarde.",
    };
  }

  const token = createOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600000);

  // La invitación y su constancia se confirman juntas, ANTES del correo.
  const save = () => db.$transaction(async (tx) => {
    await assertSeat(tx);
    await stopIfAccountChanged(tx, user);
    await tx.userInvitation.upsert({
      where: { tenantId_email: { tenantId: tenant.id, email: normalizedEmail } },
      update: { tokenHash, expiresAt, role, usedAt: null, invitedById: user.id },
      create: {
        tenantId: tenant.id,
        email: normalizedEmail,
        role,
        tokenHash,
        expiresAt,
        invitedById: user.id,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "invitation.create",
      entity: "UserInvitation",
      after: { email: normalizedEmail, role },
    }, tx);
  });
  try {
    await save();
  } catch (error) {
    return planLimit(error);
  }

  const mailFailureCode = await sendInvitationEmail({ tenant, email: normalizedEmail, role, invitedBy: user.name, token });

  if (mailFailureCode) {
    // La invitacion ya esta registrada: no se aborta. Como el invitado nunca recibio
    // el enlace, se vence de inmediato para que no bloquee un nuevo envio
    // ("Ya existe una invitacion pendiente") y se deja constancia en la auditoria.
    await db.userInvitation
      .updateMany({ where: { tenantId: tenant.id, email: normalizedEmail, tokenHash }, data: { expiresAt: new Date() } })
      .catch(() => undefined);
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "invitation.email_failed",
      entity: "UserInvitation",
      after: { email: normalizedEmail, role, errorCode: mailFailureCode },
    });
    return {
      ok: true,
      warning: "No se pudo enviar el correo de invitación. Revise la configuración de correo y vuelva a enviarla.",
    };
  }

  return { ok: true };
}

export async function listPendingInvitations(tenantSlug: string) {
  const { tenant } = await requireTenantPermission(tenantSlug, "tenant.users.invite");

  const db = getDb();
  return db.userInvitation.findMany({
    where: { tenantId: tenant.id, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      role: true,
      expiresAt: true,
      createdAt: true,
      invitedBy: { select: { name: true, email: true } },
    },
  });
}

/** Anular corta un acceso: a diferencia de invitar o reenviar, no pide confirmar la identidad (ADR-078). */
export async function revokeInvitation(tenantSlug: string, invitationId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.invite");

  const db = getDb();
  const invitation = await db.userInvitation.findFirst({
    where: { id: toRecordId(invitationId), tenantId: tenant.id, usedAt: null },
  });

  if (!invitation) return { ok: false, message: NOT_FOUND_MESSAGE };

  const revoked = await db.$transaction(async (tx) => {
    // Condicionado a `usedAt` nulo: si la aceptaron entre la lectura y este borrado, no se borra la constancia.
    const { count } = await tx.userInvitation.deleteMany({ where: { id: invitation.id, tenantId: tenant.id, usedAt: null } });
    if (count !== 1) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "invitation.revoke",
      entity: "UserInvitation",
      entityId: invitation.id,
      after: { email: invitation.email },
    }, tx);
    return true;
  });

  return revoked ? { ok: true } : { ok: false, message: NOT_FOUND_MESSAGE };
}

/**
 * Vuelve a enviar una invitación pendiente. En la base solo está el hash del token, así que se emite un enlace nuevo
 * (con otro plazo) y el anterior deja de servir. Si el correo no sale, se restaura el enlace anterior.
 */
export async function resendInvitation(
  tenantSlug: string,
  invitationId: string,
): Promise<{ ok: true; warning?: string } | { ok: false; message: string; code: InvitationErrorCode; reauth?: ReauthMethods }> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.invite");
  const identity = await requireRecentIdentity();
  if (identity) return { ok: false, code: "REAUTH_REQUIRED", message: identity.message, reauth: identity.reauth };

  const db = getDb();
  const invitation = await db.userInvitation.findFirst({
    where: { id: toRecordId(invitationId), tenantId: tenant.id, usedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!invitation) return { ok: false, code: "NOT_FOUND", message: NOT_FOUND_MESSAGE };
  if (!isInvitableRole(invitation.role) || !canGrantRole(membership.role, invitation.role)) {
    return { ok: false, code: "ROLE_NOT_ALLOWED", message: "Rol no permitido para invitación." };
  }

  const existingMember = await db.tenantMembership.findFirst({
    where: { tenantId: tenant.id, user: { email: invitation.email }, active: true },
  });
  if (existingMember) return { ok: false, code: "ALREADY_MEMBER", message: "El usuario ya es miembro de esta empresa." };

  // Reenviar alarga la reserva del cupo: se exige que quepa, como al invitar. La suya propia no cuenta dos veces.
  const assertSeat = (tx: Parameters<typeof assertWithinPlanLimit>[0]) =>
    assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "users", adding: 1, ignoreInvitationEmail: invitation.email });
  const planLimit = (error: unknown) => {
    if (!(error instanceof PlanLimitError)) throw error;
    return { ok: false as const, code: "PLAN_LIMIT" as const, message: error.message };
  };
  try {
    await db.$transaction(assertSeat);
  } catch (error) {
    return planLimit(error);
  }

  if (!(await consumeOnboardingMailQuota(tenant.id))) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: "Se alcanzó el límite de correos de alta por hora. Intente de nuevo más tarde.",
    };
  }

  const token = createOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600000);

  let replaced: boolean;
  try {
    replaced = await db.$transaction(async (tx) => {
      await assertSeat(tx);
      await stopIfAccountChanged(tx, user);
      // Condicionado al enlace que se leyó: dos reenvíos a la vez, o una aceptación en medio, no se pisan.
      const { count } = await tx.userInvitation.updateMany({
        where: { id: invitation.id, tenantId: tenant.id, usedAt: null, tokenHash: invitation.tokenHash },
        data: { tokenHash, expiresAt, invitedById: user.id },
      });
      if (count !== 1) return false;
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "invitation.resend",
        entity: "UserInvitation",
        entityId: invitation.id,
        after: { email: invitation.email, role: invitation.role },
      }, tx);
      return true;
    });
  } catch (error) {
    return planLimit(error);
  }
  if (!replaced) return { ok: false, code: "NOT_FOUND", message: NOT_FOUND_MESSAGE };

  const mailFailureCode = await sendInvitationEmail({
    tenant,
    email: invitation.email,
    role: invitation.role,
    invitedBy: user.name,
    token,
  });
  if (!mailFailureCode) return { ok: true };

  // El enlace nuevo no llegó a nadie: vuelve a valer el que la persona ya podía tener.
  await db.userInvitation
    .updateMany({
      where: { id: invitation.id, tenantId: tenant.id, usedAt: null, tokenHash },
      data: { tokenHash: invitation.tokenHash, expiresAt: invitation.expiresAt, invitedById: invitation.invitedById },
    })
    .catch(() => undefined);
  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "invitation.email_failed",
    entity: "UserInvitation",
    entityId: invitation.id,
    after: { email: invitation.email, role: invitation.role, errorCode: mailFailureCode },
  });
  return { ok: true, warning: "No se pudo enviar el correo. El enlace anterior sigue sirviendo hasta que venza." };
}
