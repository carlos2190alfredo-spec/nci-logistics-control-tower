"use server";

/**
 * Acciones de la cuenta propia: valen para cualquier persona con sesión (equipo, portal o plataforma), así que no
 * llevan empresa ni permiso. La identidad sale siempre de la sesión.
 */
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { getCurrentSession, requireAuthenticatedUser } from "@/lib/server/auth";
import { NO_PENDING_EMAIL } from "@/lib/server/access-cut";
import { appUrl } from "@/lib/server/app-url";
import { createOpaqueToken, hashPassword, hashToken, verifyPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { applyEmailChange, EMAIL_CHANGE_TTL_MINUTES } from "@/lib/server/email-change";
import { requiredEmail, requiredText } from "@/lib/server/form-schemas";
import { trySendMail } from "@/lib/server/mail";
import { logger } from "@/lib/server/logger";
import { RESET_MAX_PASSWORD_LENGTH, RESET_MIN_PASSWORD_LENGTH } from "@/lib/server/password-reset";
import { personAuditScopes } from "@/lib/server/person-tenants";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { clientIpFromHeaders } from "@/lib/server/http-security";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

const WRONG_CURRENT_PASSWORD = "La contraseña actual no es correcta.";
/** Intentos de acertar la contraseña actual: una sesión robada no puede probar sin fin. */
const ATTEMPTS = { limit: 5, windowSeconds: 15 * 60 };

const changePasswordSchema = z
  .object({
    currentPassword: z.string({ error: "Escriba su contraseña actual." }).max(1024, "La contraseña actual es demasiado larga."),
    // La misma política que el restablecimiento por correo y la aceptación de invitaciones.
    password: z
      .string({ error: "Escriba la contraseña nueva." })
      .min(RESET_MIN_PASSWORD_LENGTH, `La contraseña debe tener al menos ${RESET_MIN_PASSWORD_LENGTH} caracteres.`)
      .max(RESET_MAX_PASSWORD_LENGTH, `La contraseña no puede superar ${RESET_MAX_PASSWORD_LENGTH} caracteres.`),
    confirmation: z.string({ error: "Repita la contraseña nueva." }),
  })
  .refine((value) => value.password === value.confirmation, { path: ["confirmation"], message: "Las contraseñas no coinciden." });

/** Cambia la contraseña con la sesión abierta. Cierra las demás sesiones; la de quien la cambia sigue. */
export async function changePasswordAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireAuthenticatedUser();
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const parsed = parseForm(changePasswordSchema, formData);
  // Sin `values`: una contraseña nunca vuelve al navegador.
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors });

  const rate = await enforceRateLimit({ scope: "auth.password_change", key: user.id, ...ATTEMPTS });
  if (!rate.allowed) {
    logger.warn("password change rate limited", { userId: user.id });
    return actionError("Demasiados intentos. Espere unos minutos.");
  }

  const db = getDb();
  const actorRole = user.platformRole ?? "USER";
  const stored = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(stored.passwordHash, parsed.data.currentPassword))) {
    await audit({ actorId: user.id, actorRole, action: "auth.password_change_failed", entity: "User", entityId: user.id });
    return actionError(WRONG_CURRENT_PASSWORD, { fieldErrors: { currentPassword: WRONG_CURRENT_PASSWORD } });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const changed = await db.$transaction(async (tx) => {
    const now = new Date();
    // Condicionado al hash que se comprobó: si cambió entretanto (otro cambio o un restablecimiento), no se pisa.
    const { count } = await tx.user.updateMany({
      where: { id: user.id, passwordHash: stored.passwordHash },
      // Un cambio de correo pedido antes (quizá por otra persona) no sobrevive al cambio de contraseña.
      data: { passwordHash, failedLoginAttempts: 0, ...NO_PENDING_EMAIL },
    });
    if (count !== 1) return false;
    const closed = await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null, id: { not: session.id } },
      data: { revokedAt: now },
    });
    // Un enlace de restablecimiento pendiente o un teléfono enlazado no sobreviven al cambio.
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
    await tx.driverLocationDevice.deleteMany({ where: { userId: user.id } });
    await audit(
      { actorId: user.id, actorRole, action: "auth.password_changed", entity: "User", entityId: user.id, after: { closedSessions: closed.count } },
      tx,
    );
    return true;
  });

  if (!changed) return actionError("La contraseña cambió mientras tanto. Vuelva a iniciar sesión.");
  return actionOk("Contraseña cambiada. Se cerraron sus demás sesiones.");
}

const nameSchema = z.object({ name: requiredText("su nombre", 2, 100) });
/** El nombre se ve en el historial de cada empresa de la persona: no se cambia una y otra vez. */
const NAME_CHANGES = { limit: 3, windowSeconds: 24 * 60 * 60 };

export async function changeNameAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireAuthenticatedUser();
  const parsed = parseForm(nameSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  if (parsed.data.name === user.name) return actionOk("No había cambios.");
  const rate = await enforceRateLimit({ scope: "auth.name_change", key: user.id, ...NAME_CHANGES });
  if (!rate.allowed) return actionError("Ya cambió su nombre varias veces hoy. Inténtelo mañana.", { values: parsed.data });

  await getDb().$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { name: parsed.data.name } });
    for (const tenantId of await personAuditScopes(tx, user.id)) {
      await audit({
        tenantId,
        actorId: user.id,
        actorRole: user.platformRole ?? "USER",
        action: "user.name_changed",
        entity: "User",
        entityId: user.id,
        before: { name: user.name },
        after: { name: parsed.data.name },
      }, tx);
    }
  });
  revalidatePath("/account");
  return actionOk("Nombre guardado.");
}

const emailSchema = z.object({ email: requiredEmail("el correo nuevo", 200) });

/** La misma respuesta exista o no una cuenta con ese correo: no se revela quién está registrado. */
const EMAIL_REQUESTED =
  "Si esa dirección está libre, en unos minutos recibirá un enlace para confirmarla. Su correo actual sigue valiendo hasta entonces.";
const TOO_MANY = "Demasiados intentos. Espere unos minutos.";

/** Guarda el correo nuevo como pendiente y le envía el enlace. El correo de acceso no cambia todavía. */
export async function requestEmailChangeAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireAuthenticatedUser();
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const parsed = parseForm(emailSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const newEmail = parsed.data.email.toLowerCase().trim();
  if (newEmail === user.email.toLowerCase()) {
    return actionError("Ese ya es su correo.", { fieldErrors: { email: "Ese ya es su correo." }, values: parsed.data });
  }

  const byUser = await enforceRateLimit({ scope: "auth.email_change", key: user.id, limit: 5, windowSeconds: 3600 });
  // Nadie puede llenar de correos el buzón de otra persona, ni con varias cuentas.
  const byAddress = await enforceRateLimit({ scope: "auth.email_change.destination", key: newEmail, limit: 3, windowSeconds: 3600 });
  if (!byUser.allowed || !byAddress.allowed) return actionError(TOO_MANY);

  const db = getDb();
  const taken = (await db.user.findUnique({ where: { email: newEmail }, select: { id: true } })) !== null;
  const token = createOpaqueToken();
  const tokenHash = hashToken(token);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        pendingEmail: newEmail,
        pendingEmailTokenHash: tokenHash,
        pendingEmailExpiresAt: new Date(Date.now() + EMAIL_CHANGE_TTL_MINUTES * 60 * 1000),
      },
    });
    await audit({
      actorId: user.id,
      actorRole: user.platformRole ?? "USER",
      action: "user.email_change_requested",
      entity: "User",
      entityId: user.id,
      after: { email: newEmail },
    }, tx);
  });

  // Los correos salen DESPUÉS de responder, y un fallo de envío no cambia la respuesta ni deshace nada: ni el tiempo ni
  // un error dicen si la dirección ya tiene cuenta (SEG-06). Si no llega el enlace, se pide otra vez.
  after(async () => {
    // Con la dirección ocupada no se envía el enlace (y sin enlace nadie puede confirmar ese pendiente).
    if (!taken) {
      await trySendMail(
        {
          to: newEmail,
          subject: "Confirme su correo nuevo",
          text: [
            "Hola,",
            "",
            "Para usar esta dirección como su correo de acceso, abra este enlace y confirme:",
            appUrl(`/confirmar-correo/${token}`),
            "",
            `El enlace vale ${EMAIL_CHANGE_TTL_MINUTES} minutos y sirve una sola vez. Si no lo pidió, no haga nada.`,
          ].join("\n"),
        },
        { event: "account.email_change_link_failed", component: "account" },
      );
    }
    await trySendMail(
      {
        to: user.email,
        subject: "Pidieron cambiar el correo de su cuenta",
        text: [
          "Hola,",
          "",
          `Se pidió cambiar el correo de acceso de su cuenta a ${newEmail}. Mientras no se confirme desde allí, sigue valiendo este.`,
          "Si no fue usted, entre en «Mi cuenta», cancele el cambio y cambie su contraseña.",
        ].join("\n"),
      },
      { event: "account.email_change_notice_failed", component: "account" },
    );
  });
  revalidatePath("/account");
  return actionOk(EMAIL_REQUESTED);
}

/** Anular un cambio pendiente protege la cuenta: no pide confirmar la identidad. */
export async function cancelEmailChangeAction(_previous: ActionResult, _formData: FormData): Promise<ActionResult> {
  const user = await requireAuthenticatedUser();
  await getDb().$transaction(async (tx) => {
    const cleared = await tx.user.updateMany({ where: { id: user.id, pendingEmail: { not: null } }, data: NO_PENDING_EMAIL });
    if (cleared.count === 0) return;
    await audit({
      actorId: user.id,
      actorRole: user.platformRole ?? "USER",
      action: "user.email_change_cancelled",
      entity: "User",
      entityId: user.id,
    }, tx);
  });
  revalidatePath("/account");
  return actionOk("Cambio de correo anulado.");
}

/**
 * Confirma el correo nuevo. Exige el enlace que llegó a esa dirección Y la sesión de la misma cuenta: un enlace enviado
 * por error a otra persona (dirección mal escrita) no le sirve para quedarse con la cuenta.
 */
export async function confirmEmailChangeAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireAuthenticatedUser();
  const ip = clientIpFromHeaders(await headers());
  const rate = await enforceRateLimit({ scope: "auth.email_change.confirm", key: ip, limit: 10, windowSeconds: 15 * 60 });
  if (!rate.allowed) return actionError(TOO_MANY);

  const outcome = await applyEmailChange(String(formData.get("token") ?? ""), user.id);
  if (outcome.status === "taken") return actionError("Esa dirección ya tiene otra cuenta. Pida el cambio con otra.");
  if (outcome.status === "invalid") return actionError("El enlace venció, ya se usó o es de otra cuenta. Pida el cambio de nuevo en «Mi cuenta».");

  await trySendMail(
    {
      to: outcome.oldEmail,
      subject: "Cambió el correo de su cuenta",
      text: [
        "Hola,",
        "",
        `El correo de acceso de su cuenta ahora es ${outcome.newEmail}. Esta dirección ya no sirve para entrar.`,
        "Si no fue usted, avise de inmediato a su empresa o al soporte de NCI.",
      ].join("\n"),
    },
    { event: "account.email_changed_notice_failed", component: "account" },
  );
  // Se cerraron todas las sesiones, también esta.
  redirect("/login?correo=cambiado");
}
