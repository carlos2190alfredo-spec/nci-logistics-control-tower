"use server";

import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import type { FeedbackStatus } from "@/generated/prisma";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

export async function changeFeedbackStatusAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const feedbackId = toRecordId(formData.get("feedbackId"));
  const newStatus = String(formData.get("status") ?? "") as FeedbackStatus;
  const context = String(formData.get("context") ?? "platform");

  const validStatuses: FeedbackStatus[] = [
    "SUBMITTED", "IN_REVIEW", "ACKNOWLEDGED", "IN_PROGRESS", "RESOLVED", "CLOSED", "WONT_FIX",
  ];
  if (!validStatuses.includes(newStatus)) return idleActionResult;

  const db = getDb();

  if (context === "platform") {
    const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
    const feedback = await db.tenantFeedback.findUnique({ where: { id: feedbackId } });
    if (!feedback) return actionError("El comentario no existe o no tiene acceso a él.");
    const oldStatus = feedback.status;

    await db.$transaction(async (tx) => {
      await tx.tenantFeedback.update({
        where: { id: feedbackId },
        data: { status: newStatus },
      });
      await audit({
        tenantId: feedback.tenantId,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "feedback.status_change",
        entity: "TenantFeedback",
        entityId: feedbackId,
        before: { status: oldStatus },
        after: { status: newStatus },
      }, tx);
    });

    revalidatePath("/platform/feedback");
    revalidatePath(`/platform/feedback/${feedbackId}`);
  } else {
    const tenantSlug = String(formData.get("tenantSlug") ?? "");
    const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
      "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER",
    ]);
    const feedback = await db.tenantFeedback.findFirst({
      where: { id: feedbackId, tenantId: tenant.id },
    });
    if (!feedback) return actionError("El comentario no existe o no tiene acceso a él.");
    const oldStatus = feedback.status;

    await db.$transaction(async (tx) => {
      await tx.tenantFeedback.update({
        where: { id: feedbackId },
        data: { status: newStatus },
      });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "feedback.status_change",
        entity: "TenantFeedback",
        entityId: feedbackId,
        before: { status: oldStatus },
        after: { status: newStatus },
      }, tx);
    });

    revalidatePath(`/t/${tenantSlug}/admin/feedback`);
    revalidatePath(`/t/${tenantSlug}/admin/feedback/${feedbackId}`);
  }
  return idleActionResult;
}

export async function respondToFeedbackAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const feedbackId = toRecordId(formData.get("feedbackId"));
  const response = String(formData.get("response") ?? "").trim().slice(0, 2000);
  if (!response) return actionError("Escriba la respuesta.");

  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const db = getDb();

  const feedback = await db.tenantFeedback.findUnique({ where: { id: feedbackId } });
  if (!feedback) return actionError("El comentario no existe o no tiene acceso a él.");

  await db.$transaction(async (tx) => {
    await tx.tenantFeedback.update({
      where: { id: feedbackId },
      data: {
        response,
        respondedById: user.id,
        respondedAt: new Date(),
        status: feedback.status === "SUBMITTED" ? "IN_REVIEW" : feedback.status,
      },
    });
    await audit({
      tenantId: feedback.tenantId,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "feedback.respond",
      entity: "TenantFeedback",
      entityId: feedbackId,
      after: { responseLength: response.length },
    }, tx);
  });

  revalidatePath("/platform/feedback");
  revalidatePath(`/platform/feedback/${feedbackId}`);
  return actionOk("Respuesta enviada.");
}

export async function addFeedbackCommentAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const feedbackId = toRecordId(formData.get("feedbackId"));
  const body = String(formData.get("body") ?? "").trim().slice(0, 2000);
  const isInternal = formData.get("isInternal") === "on";
  const context = String(formData.get("context") ?? "platform");
  if (!body) return actionError("Escriba el comentario.");

  const db = getDb();

  if (context === "platform") {
    const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
    const feedback = await db.tenantFeedback.findUnique({ where: { id: feedbackId } });
    if (!feedback) return actionError("El comentario no existe o no tiene acceso a él.");

    await db.$transaction(async (tx) => {
      await tx.feedbackComment.create({
        data: {
          feedbackId,
          authorId: user.id,
          body,
          isInternal,
        },
      });
      await audit({
        tenantId: feedback.tenantId,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "feedback.comment",
        entity: "FeedbackComment",
        after: { feedbackId, isInternal },
      }, tx);
    });

    revalidatePath("/platform/feedback");
    revalidatePath(`/platform/feedback/${feedbackId}`);
  } else {
    const tenantSlug = String(formData.get("tenantSlug") ?? "");
    const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
      "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER",
    ]);
    const own = await db.tenantFeedback.findFirst({
      where: { id: feedbackId, tenantId: tenant.id },
      select: { id: true },
    });
    if (!own) return actionError("El comentario no existe o no tiene acceso a él.");

    await db.$transaction(async (tx) => {
      await tx.feedbackComment.create({
        data: {
          feedbackId,
          authorId: user.id,
          body,
          isInternal: false,
        },
      });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "feedback.comment",
        entity: "FeedbackComment",
        after: { feedbackId },
      }, tx);
    });

    revalidatePath(`/t/${tenantSlug}/admin/feedback`);
    revalidatePath(`/t/${tenantSlug}/admin/feedback/${feedbackId}`);
  }
  return actionOk("Comentario agregado.");
}
