/**
 * Comprobación de identidad reciente antes de las acciones delicadas (SEG-08, ADR-078): cambiar roles o accesos,
 * activar integraciones y anular. Va en el servidor, dentro de cada acción y DESPUÉS de autorizar rol y empresa.
 *
 * SIN "use server": la sesión sale de la cookie y nada del navegador dice si ya se confirmó.
 */
import { redirect } from "next/navigation";
import type { ReauthMethods } from "@/lib/server/action-result";
import { getCurrentSession } from "@/lib/server/auth";
import { hasRecentIdentity, userHasMfaActive } from "@/lib/server/mfa";
import { countPasskeys } from "@/lib/server/passkeys";

export const IDENTITY_REQUIRED_MESSAGE = "Por seguridad, confirme que es usted antes de continuar.";

export type IdentityRequired = { status: "error"; message: string; reauth: ReauthMethods };

/** `null` si la sesión confirmó su identidad hace poco; si no, el resultado que la acción debe devolver sin hacer nada. */
export async function requireRecentIdentity(): Promise<IdentityRequired | null> {
  const session = await getCurrentSession();
  if (!session || session.authLevel === "PARTIAL_MFA_PENDING") redirect("/login");
  if (await hasRecentIdentity(session.userId, session.id)) return null;

  const mfa = await userHasMfaActive(session.userId);
  const passkey = mfa && (await countPasskeys(session.userId)) > 0;
  return { status: "error", message: IDENTITY_REQUIRED_MESSAGE, reauth: { mfa, passkey } };
}
