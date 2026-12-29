"use server";

import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import type { FeedbackStatus } from "@/generated/prisma";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requiredText } from "@/lib/server/form-schemas";
import { FEEDBACK_TYPES, feedbackPriorityBadge, isFeedbackPriority, isFeedbackStatus } from "@/lib/ui/feedback";

export async function changeFeedbackStatusAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const feedbackId = toRecordId(formData.get("feedbackId"));
  const newStatus = String(formData.get("status") ?? "") as FeedbackStatus;
  const context = String(formData.get("context") ?? "platform");

  if (!isFeedbackStatus(newStatus)) return idleActionResult;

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
    const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.feedback.manage");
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
    const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.feedback.manage");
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

const submitSchema = z.object({
  type: z.enum(FEEDBACK_TYPES.map((item) => item.value), { error: "Elija un tipo." }),
  title: requiredText("un título", 3, 200),
  description: requiredText("la descripción", 5, 2000),
});

/** Comentario nuevo de una empresa para la plataforma. La empresa sale de la ruta y la membresía. */
export async function submitFeedbackAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.feedback.submit");
  const parsed = parseForm(submitSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const { type, title, description } = parsed.data;

  await getDb().$transaction(async (tx) => {
    const created = await tx.tenantFeedback.create({
      data: { tenantId: tenant.id, userId: user.id, type, title, description },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "feedback.submit",
      entity: "TenantFeedback",
      entityId: created.id,
      after: { title, type },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/feedback`);
  return actionOk("Comentario enviado.");
}

/** La prioridad la fija la plataforma, que es quien atiende. */
export async function changeFeedbackPriorityAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const feedbackId = toRecordId(formData.get("feedbackId"));
  const priority = String(formData.get("priority") ?? "");
  if (!isFeedbackPriority(priority)) return actionError("Elija una prioridad.");

  const db = getDb();
  const feedback = await db.tenantFeedback.findUnique({ where: { id: feedbackId } });
  if (!feedback) return actionError("El comentario no existe o no tiene acceso a él.");

  await db.$transaction(async (tx) => {
    await tx.tenantFeedback.update({ where: { id: feedbackId }, data: { priority } });
    await audit({
      tenantId: feedback.tenantId,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "feedback.priority_change",
      entity: "TenantFeedback",
      entityId: feedbackId,
      before: { priority: feedback.priority },
      after: { priority },
    }, tx);
  });

  revalidatePath("/platform/feedback");
  revalidatePath(`/platform/feedback/${feedbackId}`);
  return actionOk(`Prioridad guardada: ${feedbackPriorityBadge(priority).label}.`);
}
