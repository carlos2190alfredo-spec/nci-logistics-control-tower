"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isTenantPath } from "@/lib/domain/notice-links";
import { isUuid, toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { requireTenantAccess } from "@/lib/server/auth";
import { markAllNoticesRead, markNoticeRead } from "@/lib/server/user-notices";

/** Abre un aviso propio: queda leído y lleva a su pantalla. Marcar lo propio como leído no se audita. */
export async function openNoticeAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant } = await requireTenantAccess(tenantSlug);
  const id = toRecordId(formData.get("noticeId"));
  const notice = isUuid(id) ? await markNoticeRead(tenant.id, user.id, id) : null;
  if (!notice) return actionError("El aviso no existe.");
  revalidatePath(`/t/${tenant.slug}/notices`);
  if (isTenantPath(notice.href, tenant.slug)) redirect(notice.href);
  return actionOk("Aviso marcado como leído.");
}

export async function markAllNoticesReadAction(tenantSlug: string, _previous: ActionResult, _formData: FormData): Promise<ActionResult> {
  const { user, tenant } = await requireTenantAccess(tenantSlug);
  await markAllNoticesRead(tenant.id, user.id);
  revalidatePath(`/t/${tenant.slug}/notices`);
  return actionOk("Todos los avisos quedaron leídos.");
}
