"use server";

/**
 * Acciones de la plataforma sobre el ACCESO del propietario de una empresa: corregir su correo y reenviarle el enlace.
 * Cambiar el correo de un propietario es la vía más directa para quedarse con la empresa: solo el super administrador,
 * con identidad confirmada, nunca sobre una cuenta compartida con otra empresa o del personal de la plataforma, y
 * dejando sin efecto todo acceso anterior.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { toRecordId } from "@/lib/ids";
import { NO_PENDING_EMAIL } from "@/lib/server/access-cut";
import { resetUnclaimedAccount } from "@/lib/server/account-claim";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { hashPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { requiredEmail } from "@/lib/server/form-schemas";
import { trySendMail } from "@/lib/server/mail";
import { generateUnusablePassword } from "@/lib/server/password-reset";
import { lockTenantForCreate } from "@/lib/server/trip-creation";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { consumeOnboardingMailQuota, sendOwnerWelcomeMail } from "@/lib/server/welcome-mail";

const emailSchema = z.object({ email: requiredEmail("el correo nuevo del propietario", 200) });

const NOT_FOUND = "No se encontró a ese propietario.";
const QUOTA = "Se alcanzó el límite de correos de esta empresa por hora. Inténtelo más tarde.";

/** El propietario ACTIVO de ESA empresa. La empresa y la membresía del formulario deben coincidir. */
async function loadOwner(rawTenantId: unknown, rawMembershipId: unknown) {
  return getDb().tenantMembership.findFirst({
    where: { id: toRecordId(rawMembershipId), tenantId: toRecordId(rawTenantId), role: "TENANT_OWNER", active: true },
    select: {
      id: true,
      tenant: { select: { id: true, name: true, status: true, contactEmail: true } },
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          active: true,
          platformRole: true,
          lastLoginAt: true,
          emailVerified: true,
          tenantMemberships: { select: { tenantId: true } },
          customerMemberships: { select: { tenantId: true } },
        },
      },
    },
  });
}

export async function changeOwnerEmailAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const form = parseForm(emailSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const email = form.data.email.toLowerCase().trim();
  const fail = (message: string) => actionError(message, { fieldErrors: { email: message }, values: form.data });

  const owner = await loadOwner(formData.get("tenantId"), formData.get("membershipId"));
  if (!owner) return actionError(NOT_FOUND);
  const { tenant, user: target } = owner;

  if (target.platformRole) return actionError("La cuenta de este propietario es del personal de la plataforma: no se cambia desde aquí.");
  const memberships = [...target.tenantMemberships, ...target.customerMemberships];
  if (memberships.some((membership) => membership.tenantId !== tenant.id)) {
    return actionError("Esta cuenta también pertenece a otra empresa y cambiarla la afectaría. La persona puede cambiar su correo en «Mi cuenta».");
  }
  if (email === target.email.toLowerCase()) return fail("Ese ya es el correo del propietario.");

  const db = getDb();
  const taken = "Ese correo ya tiene una cuenta. Use otro.";
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) return fail(taken);
  if (!(await consumeOnboardingMailQuota(tenant.id))) return actionError(QUOTA);

  const unusableHash = await hashPassword(generateUnusablePassword());
  let revokedInvitations = 0;
  try {
    await db.$transaction(async (tx) => {
      // El mismo bloqueo que toma quien invita: una invitación que se esté guardando ahora entra antes (y se anula
      // aquí abajo) o espera a que esto termine (y entonces ya no puede guardarse).
      await lockTenantForCreate(tx, tenant.id);
      // El enlace del alta pudo llegar a un desconocido: quien tuviera contraseña, sesiones o segundo factor los pierde.
      await resetUnclaimedAccount(tx, target.id, unusableHash);
      await tx.user.update({
        where: { id: target.id },
        data: {
          email,
          emailVerified: false,
          emailVerifyToken: null,
          emailVerifyTokenExpiresAt: null,
          // La persona correcta nunca ha entrado: así se le puede reenviar el acceso.
          lastLoginAt: null,
          ...NO_PENDING_EMAIL,
        },
      });
      // Quien tuvo la cuenta pudo invitar a otra dirección suya: lo que no se haya usado deja de servir.
      const invitations = await tx.userInvitation.findMany({
        where: { tenantId: tenant.id, invitedById: target.id, usedAt: null },
        select: { id: true, email: true, role: true },
      });
      for (const invitation of invitations) {
        const { count } = await tx.userInvitation.deleteMany({ where: { id: invitation.id, tenantId: tenant.id, usedAt: null } });
        if (count !== 1) continue;
        revokedInvitations += 1;
        await audit({
          tenantId: tenant.id,
          actorId: user.id,
          actorRole: user.platformRole,
          action: "invitation.revoke",
          entity: "UserInvitation",
          entityId: invitation.id,
          after: { email: invitation.email, role: invitation.role, reason: "owner_email_change" },
        }, tx);
      }
      // Los contactos que se llenaron solos con el correo equivocado también se corrigen.
      if (tenant.contactEmail?.toLowerCase() === target.email.toLowerCase()) {
        await tx.tenant.update({ where: { id: tenant.id }, data: { contactEmail: email } });
      }
      await tx.tenantBranding.updateMany({ where: { tenantId: tenant.id, supportMail: target.email }, data: { supportMail: email } });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "tenant.owner_email_change",
        entity: "User",
        entityId: target.id,
        before: { email: target.email },
        after: { email },
      }, tx);
    });
  } catch (error) {
    if (!isUniqueViolation(error, "email")) throw error;
    return fail(taken);
  }

  const welcome = await sendOwnerWelcomeMail({
    tenantId: tenant.id,
    tenantName: tenant.name,
    userId: target.id,
    to: email,
    ownerName: target.name,
    isNewUser: true,
    emailVerified: false,
  });
  await trySendMail(
    {
      to: target.email,
      subject: "Cambió el correo de acceso de su cuenta",
      text: [
        "Hola,",
        "",
        `El soporte de NCI cambió el correo de acceso de la cuenta de propietario de ${tenant.name}.`,
        "Esta dirección ya no sirve para entrar. Si no lo esperaba, avise al soporte de NCI.",
      ].join("\n"),
    },
    { event: "account.owner_email_notice_failed", component: "owner-access", tenantId: tenant.id },
  );

  revalidatePath(`/platform/tenants/${tenant.id}`);
  if (!welcome.ok) {
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "tenant.welcome_email_failed",
      entity: "Tenant",
      entityId: tenant.id,
      after: { ownerUserId: target.id, errorCode: welcome.code },
    });
    return actionError("El correo se cambió, pero no salió el mensaje de acceso. Use «Reenviar acceso».");
  }
  const revoked = revokedInvitations ? ` Invitaciones sin usar anuladas: ${revokedInvitations}.` : "";
  return actionOk(`Correo cambiado. Se envió a la dirección nueva el enlace para crear la contraseña.${revoked}`);
}

export async function resendOwnerAccessAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const owner = await loadOwner(formData.get("tenantId"), formData.get("membershipId"));
  if (!owner) return actionError(NOT_FOUND);
  const { tenant, user: target } = owner;

  if (tenant.status !== "ACTIVE") return actionError("La empresa no está activa. Reactívela antes de enviar el acceso.");
  if (!target.active || target.platformRole) return actionError("A esta cuenta no se le puede enviar un acceso desde aquí.");
  // No se anulan los enlaces de quien ya usa su cuenta: para eso está «Olvidé mi contraseña».
  if (target.lastLoginAt) {
    return actionError("Esa persona ya entró antes. Si no recuerda la contraseña, puede usar «¿Olvidó su contraseña?» en la pantalla de entrada.");
  }
  if (!(await consumeOnboardingMailQuota(tenant.id))) return actionError(QUOTA);

  const welcome = await sendOwnerWelcomeMail({
    tenantId: tenant.id,
    tenantName: tenant.name,
    userId: target.id,
    to: target.email,
    ownerName: target.name,
    isNewUser: true,
    emailVerified: target.emailVerified,
  });
  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: user.platformRole,
    action: welcome.ok ? "tenant.owner_access_resend" : "tenant.welcome_email_failed",
    entity: "Tenant",
    entityId: tenant.id,
    after: { ownerUserId: target.id, ...(welcome.ok ? {} : { errorCode: welcome.code }) },
  });
  revalidatePath(`/platform/tenants/${tenant.id}`);
  if (!welcome.ok) return actionError("No salió el correo. Revise el correo de la plataforma e inténtelo de nuevo.");
  return actionOk(`Se envió a ${target.email} un enlace nuevo para crear la contraseña.`);
}
