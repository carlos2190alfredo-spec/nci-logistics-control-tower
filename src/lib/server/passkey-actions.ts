"use server";

import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { normalizePasskeyName } from "@/lib/domain/passkeys";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import {
  getPartialSession,
  promoteSessionToMfaVerified,
  requireAuthenticatedUser,
  revokeOtherSessions,
} from "@/lib/server/auth";
import { verifyPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { resolveHomePath } from "@/lib/server/home-path";
import { recordIdentityVerification, verifyMfaCode, verifyRecoveryCode } from "@/lib/server/mfa";
import {
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  removePasskey,
  startPasskeyAuthentication,
  startPasskeyRegistration,
} from "@/lib/server/passkeys";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * Alta, baja y entrada con llaves de acceso (ADR-074). La cuenta y la sesión salen de la cookie; nada del navegador
 * dice de quién es la llave. Registrar exige otra vez la contraseña y el código del autenticador: una sesión
 * abierta y ajena no basta para dejar una puerta propia. Para quitar vale también un código de recuperación, porque
 * el motivo habitual es haber perdido el teléfono.
 */

const reauthSchema = z.object({
  password: z.string().min(1).max(200),
  code: z.string().trim().min(6).max(40),
});
const TOTP_CODE = /^\d{6}$/;

/** La forma que manda el navegador; la firma la comprueba la librería. */
const credentialSchema = z.object({
  id: z.string().min(1).max(1500),
  rawId: z.string().min(1).max(1500),
  type: z.literal("public-key"),
  response: z.record(z.string(), z.unknown()),
});
const MAX_CREDENTIAL_JSON = 32_000;

function parseCredential<T>(value: unknown): T | null {
  if (JSON.stringify(value ?? null).length > MAX_CREDENTIAL_JSON) return null;
  return credentialSchema.safeParse(value).success ? (value as T) : null;
}

async function currentAccount() {
  const user = await requireAuthenticatedUser();
  const session = await getPartialSession();
  if (!session) redirect("/login");
  return { user, sessionId: session.id };
}

/** Vuelve a pedir contraseña y código. Devuelve el mensaje de error, o `null` si la persona es quien dice. */
async function reauthenticate(
  { user: { id: userId }, sessionId }: Awaited<ReturnType<typeof currentAccount>>,
  formData: FormData,
  { allowRecovery = false } = {},
): Promise<string | null> {
  const rate = await enforceRateLimit({ scope: "auth.mfa.manage", key: userId, limit: 10, windowSeconds: 900 });
  if (!rate.allowed) return "Demasiados intentos. Espere unos minutos.";
  const parsed = reauthSchema.safeParse({ password: formData.get("password"), code: formData.get("code") });
  if (!parsed.success) return "Escriba su contraseña y el código.";
  const { code } = parsed.data;

  const account = await getDb().user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  // La contraseña primero: con una equivocada no se gasta ningún código de recuperación.
  const ok =
    account !== null &&
    (await verifyPassword(account.passwordHash, parsed.data.password)) &&
    (TOTP_CODE.test(code)
      ? (await verifyMfaCode(userId, code)).valid
      : allowRecovery && (await verifyRecoveryCode(userId, code)).valid);
  if (!ok) {
    await audit({ actorId: userId, actorRole: "USER", action: "mfa.reauth_failed", entity: "User", entityId: userId });
    return "Contraseña o código incorrectos. Si ya usó ese código, espere el siguiente.";
  }
  await recordIdentityVerification(userId, sessionId, "reauth");
  return null;
}

export type PasskeyRegistrationStart =
  | { ok: true; options: Parameters<typeof import("@simplewebauthn/browser").startRegistration>[0]["optionsJSON"] }
  | { ok: false; message: string };

export async function beginPasskeyRegistrationAction(formData: FormData): Promise<PasskeyRegistrationStart> {
  const account = await currentAccount();
  const { user, sessionId } = account;
  if (!normalizePasskeyName(formData.get("name"))) return { ok: false, message: "Ponga un nombre a la llave (máximo 60 letras)." };
  const denied = await reauthenticate(account, formData);
  if (denied) return { ok: false, message: denied };

  const started = await startPasskeyRegistration({ userId: user.id, sessionId, userName: user.email });
  if (!started.ok) {
    return {
      ok: false,
      message: started.error === "LIMIT" ? "Ya tiene el máximo de llaves. Quite una antes." : "Active primero la verificación en dos pasos.",
    };
  }
  return { ok: true, options: started.options };
}

export async function finishPasskeyRegistrationAction(name: string, response: unknown): Promise<ActionResult> {
  const { user, sessionId } = await currentAccount();
  const cleanName = normalizePasskeyName(name);
  const credential = parseCredential<RegistrationResponseJSON>(response);
  if (!cleanName || !credential) return actionError("No se pudo leer la respuesta de la llave.");

  const result = await finishPasskeyRegistration({ userId: user.id, sessionId, name: cleanName, response: credential });
  if (!result.ok) {
    if (result.error === "CHALLENGE") return actionError("La solicitud venció. Empiece otra vez.");
    if (result.error === "DUPLICATE") return actionError("Esa llave ya está registrada.");
    return actionError("No se pudo registrar la llave.");
  }
  revalidatePath("/account/security");
  return actionOk("Llave registrada. La próxima vez puede usarla en lugar del código.");
}

export async function removePasskeyAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const account = await currentAccount();
  const { user, sessionId } = account;
  const id = z.string().uuid().safeParse(formData.get("passkeyId"));
  if (!id.success) return actionError("Llave no encontrada.");
  const denied = await reauthenticate(account, formData, { allowRecovery: true });
  if (denied) return actionError(denied);

  if (!(await removePasskey(user.id, id.data))) return actionError("Llave no encontrada.");
  // Se quita normalmente porque el aparato se perdió: las demás sesiones abiertas se cierran.
  await revokeOtherSessions(user.id, sessionId);
  revalidatePath("/account/security");
  return actionOk("Llave quitada. Las demás sesiones abiertas se cerraron.");
}

/** Confirmar la identidad con la llave antes de una acción delicada (ADR-078). Exige sesión completa. */
export async function beginPasskeyReauthAction(): Promise<PasskeyLoginStart> {
  const { user, sessionId } = await currentAccount();
  const rate = await enforceRateLimit({ scope: "auth.mfa.passkey.start", key: user.id, limit: 20, windowSeconds: 900 });
  if (!rate.allowed) return { ok: false, message: "Demasiados intentos. Espere unos minutos." };

  const options = await startPasskeyAuthentication({ userId: user.id, sessionId }, "reauth");
  return options ? { ok: true, options } : { ok: false, message: "Esta cuenta no tiene llaves. Use el código." };
}

export async function finishPasskeyReauthAction(response: unknown): Promise<{ ok: true } | { message: string }> {
  const { user, sessionId } = await currentAccount();
  const rate = await enforceRateLimit({ scope: "auth.mfa.manage", key: user.id, limit: 10, windowSeconds: 900 });
  if (!rate.allowed) return { message: "Demasiados intentos. Espere unos minutos." };

  const credential = parseCredential<AuthenticationResponseJSON>(response);
  const result = credential
    ? await finishPasskeyAuthentication({ userId: user.id, sessionId, response: credential }, "reauth")
    : { ok: false as const, error: "INVALID" as const };
  if (!result.ok) {
    await audit({ actorId: user.id, actorRole: "USER", action: "mfa.reauth_failed", entity: "User", entityId: user.id });
    return { message: "No se pudo verificar la llave. Intente de nuevo o use el código." };
  }

  await getDb().$transaction(async (tx) => {
    await recordIdentityVerification(user.id, sessionId, "reauth", tx);
    await audit({
      actorId: user.id,
      actorRole: "USER",
      action: "auth.identity_confirmed",
      entity: "Session",
      entityId: sessionId,
      after: { method: "passkey", passkeyId: result.passkeyId },
    }, tx);
  });
  return { ok: true };
}

async function pendingLogin() {
  const session = await getPartialSession();
  if (!session || session.authLevel !== "PARTIAL_MFA_PENDING") redirect("/login");
  return session;
}

export type PasskeyLoginStart =
  | { ok: true; options: Parameters<typeof import("@simplewebauthn/browser").startAuthentication>[0]["optionsJSON"] }
  | { ok: false; message: string };

export async function beginPasskeyLoginAction(): Promise<PasskeyLoginStart> {
  const session = await pendingLogin();
  const rate = await enforceRateLimit({ scope: "auth.mfa.passkey.start", key: session.userId, limit: 20, windowSeconds: 900 });
  if (!rate.allowed) return { ok: false, message: "Demasiados intentos. Espere unos minutos." };

  const options = await startPasskeyAuthentication({ userId: session.userId, sessionId: session.id });
  return options ? { ok: true, options } : { ok: false, message: "Esta cuenta no tiene llaves. Use el código." };
}

export async function finishPasskeyLoginAction(response: unknown): Promise<{ message: string }> {
  const session = await pendingLogin();
  const rate = await enforceRateLimit({ scope: "auth.mfa.verify", key: session.userId, limit: 10, windowSeconds: 900 });
  if (!rate.allowed) return { message: "Demasiados intentos. Espere unos minutos." };

  const credential = parseCredential<AuthenticationResponseJSON>(response);
  const result = credential
    ? await finishPasskeyAuthentication({ userId: session.userId, sessionId: session.id, response: credential })
    : { ok: false as const, error: "INVALID" as const };
  if (!result.ok) {
    await audit({
      actorId: session.userId,
      actorRole: "USER",
      action: "mfa.login_passkey_failed",
      entity: "Session",
      entityId: session.id,
      after: { reason: result.error },
    });
    return { message: "No se pudo verificar la llave. Intente de nuevo o use el código." };
  }

  await promoteSessionToMfaVerified(session.id, (tx) =>
    audit({
      actorId: session.userId,
      actorRole: "USER",
      action: "mfa.login_verified_passkey",
      entity: "Session",
      entityId: session.id,
      after: { passkeyId: result.passkeyId },
    }, tx),
  );
  redirect(await resolveHomePath(session.userId));
}
