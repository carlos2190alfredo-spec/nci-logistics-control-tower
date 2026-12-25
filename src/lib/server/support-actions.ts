"use server";

import { toRecordId } from "@/lib/ids";
import { actionError, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

const ALLOWED_ROLES = ["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"] as const;

const startSchema = z.object({
  tenantId: z.string().uuid(),
  reason: z.string().min(4).max(500),
  durationMinutes: z.coerce.number().int().min(5).max(240).default(60),
});

/** Inicia una sesión de soporte para un tenant. Auditada; expira a los N min. */
export async function startSupportSessionAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole([...ALLOWED_ROLES]);
  const form = startSchema.safeParse({
    tenantId: toRecordId(formData.get("tenantId")),
    reason: formData.get("reason"),
    durationMinutes: formData.get("durationMinutes") ?? "60",
  });
  if (!form.success) return actionError("Revise la empresa, el motivo (de 4 a 500 caracteres) y la duración.");
  const parsed = form.data;

  const db = getDb();
  const tenant = await db.tenant.findFirst({ where: { id: parsed.tenantId } });
  if (!tenant) return actionError("La empresa no existe.");

  // Cerrar automáticamente cualquier sesión previa aún activa del mismo usuario
  // sobre el mismo tenant, para mantener el estado de auditoría consistente.
  await db.$transaction(async (tx) => {
    await tx.tenantSupportSession.updateMany({
      where: { tenantId: parsed.tenantId, userId: user.id, endedAt: null },
      data: { endedAt: new Date(), endedById: user.id, closeNotes: "Reemplazada por nueva sesión" },
    });

    const created = await tx.tenantSupportSession.create({
      data: {
        tenantId: parsed.tenantId,
        userId: user.id,
        reason: parsed.reason,
        expiresAt: new Date(Date.now() + parsed.durationMinutes * 60_000),
      },
    });

    await audit({
      tenantId: parsed.tenantId,
      actorId: user.id,
      actorRole: user.platformRole ?? "PLATFORM_SUPPORT",
      action: "support.session.start",
      entity: "TenantSupportSession",
      entityId: created.id,
      after: { reason: parsed.reason, durationMinutes: parsed.durationMinutes },
    }, tx);
  });

  revalidatePath(`/platform/tenants/${parsed.tenantId}`);
  revalidatePath(`/t/${tenant.slug}`);
  // La sesión de soporte es una constancia, no una membresía: un usuario de plataforma no entra al espacio de la
  // empresa (rebotaba al login), así que vuelve a la ficha de la empresa (AUTZ-05).
  redirect(`/platform/tenants/${parsed.tenantId}`);
}

const endSchema = z.object({
  sessionId: z.string().uuid(),
  closeNotes: z.string().max(500).optional(),
});

export async function endSupportSessionAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole([...ALLOWED_ROLES]);
  const form = endSchema.safeParse({
    sessionId: toRecordId(formData.get("sessionId")),
    closeNotes: formData.get("closeNotes")?.toString()?.trim() || undefined,
  });
  if (!form.success) return actionError("Las notas de cierre admiten hasta 500 caracteres.");
  const parsed = form.data;

  const db = getDb();
  const existing = await db.tenantSupportSession.findUnique({
    where: { id: parsed.sessionId },
    select: { id: true, tenantId: true, endedAt: true, userId: true, tenant: { select: { slug: true } } },
  });
  if (!existing) return actionError("La sesión de soporte no existe.");
  if (existing.endedAt) redirect(`/platform/tenants/${existing.tenantId}`);
  // Solo quien la abrió o un super administrador la cierra: soporte no cierra la sesión de otra persona.
  if (existing.userId !== user.id && user.platformRole !== "PLATFORM_SUPER_ADMIN") {
    redirect(`/platform/tenants/${existing.tenantId}?error=support_session_not_yours`);
  }

  await db.$transaction(async (tx) => {
    await tx.tenantSupportSession.update({
      where: { id: parsed.sessionId },
      data: { endedAt: new Date(), endedById: user.id, closeNotes: parsed.closeNotes ?? null },
    });
    await audit({
      tenantId: existing.tenantId,
      actorId: user.id,
      actorRole: user.platformRole ?? "PLATFORM_SUPPORT",
      action: "support.session.end",
      entity: "TenantSupportSession",
      entityId: parsed.sessionId,
      after: { closeNotes: parsed.closeNotes ?? null },
    }, tx);
  });

  revalidatePath(`/platform/tenants/${existing.tenantId}`);
  revalidatePath(`/t/${existing.tenant.slug}`);
  redirect(`/platform/tenants/${existing.tenantId}`);
}
