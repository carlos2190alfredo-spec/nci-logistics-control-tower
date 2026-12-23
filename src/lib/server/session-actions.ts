"use server";

import { toRecordId } from "@/lib/ids";
import { actionError, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuthenticatedUser, getCurrentSession, revokeAllUserSessions, revokeOtherSessions, revokeSessionById } from "@/lib/server/auth";

export async function revokeSessionAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const sessionId = toRecordId(formData.get("sessionId"));
  const user = await requireAuthenticatedUser();
  const current = await getCurrentSession();
  const revoked = await revokeSessionById(user.id, sessionId);
  if (!revoked) return actionError("La sesión no existe o ya estaba cerrada.");
  // Si el usuario revoco su propia sesion activa, salir.
  if (current && current.id === sessionId) {
    redirect("/login");
  }
  revalidatePath("/account/sessions");
  return idleActionResult;
}

export async function revokeOtherSessionsAction() {
  const user = await requireAuthenticatedUser();
  const current = await getCurrentSession();
  if (!current) redirect("/login");
  await revokeOtherSessions(user.id, current!.id);
  revalidatePath("/account/sessions");
}

export async function revokeAllSessionsAction() {
  const user = await requireAuthenticatedUser();
  await revokeAllUserSessions(user.id, "user-initiated");
  redirect("/login");
}
