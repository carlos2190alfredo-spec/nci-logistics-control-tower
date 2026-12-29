"use server";

import { toRecordId } from "@/lib/ids";
import { parseForm } from "@/lib/catalog/form";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { actionError, actionOk, type ActionResult, idleActionResult } from "@/lib/server/action-result";
import { choice, optionalText, requiredEmail, requiredText } from "@/lib/server/form-schemas";
import { newTenantModuleFeatureRows } from "@/lib/modules";
import { ensureServiceTypeTemplates } from "@/lib/server/service-type-seed";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { SubscriptionStatus, TenantPlanCode, type TenantStatus } from "@/generated/prisma";
import { resetUnclaimedAccount } from "@/lib/server/account-claim";
import { planOwnerAccount } from "@/lib/server/account-claim-rules";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { hashPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { generateUnusablePassword } from "@/lib/server/password-reset";
import { initialSupportMail } from "@/lib/server/support-mail-rules";
import { sendOwnerWelcomeMail } from "@/lib/server/welcome-mail";

const contactEmailField = z.string().trim().max(200).email("Revise el correo de contacto: no parece un correo.").optional();

const createTenantSchema = z.object({
  name: requiredText("el nombre comercial", 2, 100),
  legalName: requiredText("el nombre legal", 2, 200),
  slug: requiredText("el identificador de la URL", 3, 60).pipe(
    z
      .string()
      .regex(/^[a-z0-9-]+$/, "El identificador usa solo minúsculas, números y guiones.")
      // Las consultas de archivos distinguen el POD por «/pod/» en la clave (CR-05).
      .refine((value) => value !== "pod", "Ese identificador está reservado."),
  ),
  planCode: choice(["DEMO", "STARTER", "PROFESSIONAL", "ENTERPRISE"], "el plan"),
  ownerName: requiredText("el nombre del propietario", 2, 100),
  ownerEmail: requiredEmail("el correo del propietario", 200),
  contactName: optionalText("el nombre de contacto", 100),
  contactEmail: contactEmailField,
  contactPhone: optionalText("el teléfono", 30),
  taxId: optionalText("el RUC", 50),
  internalNotes: optionalText("las notas internas", 2000),
  isDemo: z.boolean().default(false),
});

export async function createTenantFullAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const form = parseForm(createTenantSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const plan = await db.tenantPlan.findUniqueOrThrow({ where: { code: parsed.planCode as TenantPlanCode } });

  // Ninguna contrasena viaja por correo: la cuenta nueva nace con una contrasena
  // aleatoria que nadie conoce y el propietario define la suya con un enlace de un solo uso.
  const passwordHash = await hashPassword(generateUnusablePassword());
  const ownerEmailNorm = parsed.ownerEmail.toLowerCase().trim();

  // SEG-01: una cuenta que ya existe solo se hace propietaria si la persona ya la reclamó (verificó su correo). Una
  // cuenta sin reclamar pudo ser creada por otra empresa con una contraseña elegida por ella: se anula antes.
  const existingOwner = await db.user.findUnique({
    where: { email: ownerEmailNorm },
    select: { id: true, emailVerified: true, active: true, platformRole: true },
  });
  const ownerPlan = planOwnerAccount(
    existingOwner
      ? { emailVerified: existingOwner.emailVerified, active: existingOwner.active, isPlatformStaff: existingOwner.platformRole !== null }
      : null,
  );
  if (ownerPlan.action === "REFUSE") {
    const message =
      ownerPlan.reason === "PLATFORM_STAFF"
        ? "Ese correo es de una cuenta del personal de la plataforma y no puede ser propietario de una empresa. Use otro correo."
        : "Ese correo pertenece a una cuenta desactivada. Use otro correo o reactive la cuenta primero.";
    return actionError(message, { fieldErrors: { ownerEmail: message } });
  }

  const createTenant = async () => {
    return db.$transaction(async (tx) => {
      const t = await tx.tenant.create({
        data: {
          name: parsed.name,
          legalName: parsed.legalName,
          slug: parsed.slug,
          planId: plan.id,
          status: "ACTIVE",
          subscriptionStatus: parsed.isDemo ? "TRIAL" : "TRIAL",
          isDemo: parsed.isDemo,
          contactName: parsed.contactName || parsed.ownerName,
          contactEmail: parsed.contactEmail || ownerEmailNorm,
          contactPhone: parsed.contactPhone || null,
          taxId: parsed.taxId || null,
          internalNotes: parsed.internalNotes || null,
          activatedAt: new Date(),
          branding: { create: { wordmark: parsed.name, supportMail: initialSupportMail({ contactEmail: parsed.contactEmail, ownerEmail: ownerEmailNorm }), footerText: "Tecnología desarrollada por NCI Automation" } },
          settings: { create: {} },
          // Las funciones del plan no se copian aquí: se leen siempre del plan actual (AUTZ-06, `plan-features.ts`).
          features: { create: newTenantModuleFeatureRows() },
        },
      });

      // Todo tenant nuevo nace con los tipos de servicio sugeridos (ADR-038): el catalogo no queda vacio.
      await ensureServiceTypeTemplates(tx, t.id);

      let ou = await tx.user.findUnique({ where: { email: ownerEmailNorm } });
      const isNew = !ou;
      if (ou && ownerPlan.action === "LINK_AFTER_RESET") {
        ou = await resetUnclaimedAccount(tx, ou.id, passwordHash);
      }
      if (!ou) {
        ou = await tx.user.create({
          data: {
            name: parsed.ownerName,
            email: ownerEmailNorm,
            passwordHash,
            emailVerified: false,
          },
        });
      }

      await tx.tenantMembership.create({
        data: { tenantId: t.id, userId: ou.id, role: "TENANT_OWNER" },
      });

      // La constancia entra con el alta: queda registrada aunque el correo de abajo falle o la función se corte.
      // Las notas internas son de la plataforma: no se copian en la auditoría de la empresa.
      await audit({
        tenantId: t.id,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "tenant.create",
        entity: "Tenant",
        entityId: t.id,
        after: { ...parsed, internalNotes: undefined, ownerUserId: ou.id, ownerAccountPlan: ownerPlan.action },
      }, tx);

      return { tenant: t, ownerUser: ou, ownerIsNew: isNew };
    });
  };
  let createdTenant: Awaited<ReturnType<typeof createTenant>>;
  try {
    createdTenant = await createTenant();
  } catch (error) {
    if (!isUniqueViolation(error, "slug")) throw error;
    const message = "Ya existe una empresa con ese identificador de URL.";
    return actionError(message, { fieldErrors: { slug: message } });
  }
  const { tenant, ownerUser, ownerIsNew } = createdTenant;

  const welcome = await sendOwnerWelcomeMail({
    tenantId: tenant.id,
    tenantName: parsed.name,
    userId: ownerUser.id,
    to: ownerEmailNorm,
    ownerName: parsed.ownerName,
    // Una cuenta anulada (LINK_AFTER_RESET) recibe, como una nueva, el enlace para definir su contraseña.
    isNewUser: ownerIsNew || ownerPlan.action === "LINK_AFTER_RESET",
    emailVerified: ownerUser.emailVerified,
  });
  if (!welcome.ok) {
    // El tenant ya existe: no se aborta. Queda en log, auditoria y en el parametro
    // `warning` del detalle. El propietario puede usar "Recuperar contraseña" en
    // cuanto el correo funcione.
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "tenant.welcome_email_failed",
      entity: "Tenant",
      entityId: tenant.id,
      after: { ownerUserId: ownerUser.id, errorCode: welcome.code },
    });
  }

  revalidatePath("/platform");
  revalidatePath("/platform/tenants");
  redirect(`/platform/tenants/${tenant.id}${welcome.ok ? "" : "?warning=welcome_email_failed"}`);
}

const updateTenantSchema = z.object({
  name: requiredText("el nombre comercial", 2, 100),
  legalName: requiredText("el nombre legal", 2, 200),
  contactName: optionalText("el nombre de contacto", 100),
  contactEmail: contactEmailField,
  contactPhone: optionalText("el teléfono", 30),
  taxId: optionalText("el RUC", 50),
  internalNotes: optionalText("las notas internas", 2000),
});

export async function updateTenantAction(
  tenantId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  tenantId = toRecordId(tenantId);
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const db = getDb();
  const existing = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!existing) return actionError("La empresa no existe.");

  const form = parseForm(updateTenantSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  await db.$transaction(async (tx) => {
    const updated = await tx.tenant.update({
      where: { id: tenantId },
      data: {
        name: parsed.name,
        legalName: parsed.legalName,
        contactName: parsed.contactName || null,
        contactEmail: parsed.contactEmail || null,
        contactPhone: parsed.contactPhone || null,
        taxId: parsed.taxId || null,
        internalNotes: parsed.internalNotes || null,
      },
    });
    await audit({
      tenantId,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "tenant.update",
      entity: "Tenant",
      entityId: tenantId,
      before: { ...existing, internalNotes: undefined },
      after: { ...updated, internalNotes: undefined, internalNotesChanged: existing.internalNotes !== updated.internalNotes },
    }, tx);
  });
  revalidatePath("/platform/tenants");
  redirect(`/platform/tenants/${tenantId}`);
}

export async function changeTenantStatusAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  // Deja sin acceso (o se lo devuelve) a toda una empresa: se confirma la identidad (ADR-078).
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const tenantId = toRecordId(formData.get("tenantId"));
  const action = String(formData.get("action") ?? "") as "suspend" | "reactivate" | "archive";

  const db = getDb();
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) return actionError("La empresa no existe.");

  const statusMap: Record<string, TenantStatus> = {
    suspend: "SUSPENDED",
    reactivate: "ACTIVE",
    archive: "ARCHIVED",
  };
  const newStatus = statusMap[action];
  if (!newStatus) return idleActionResult;

  const now = new Date();
  await db.$transaction(async (tx) => {
    const updated = await tx.tenant.update({
      where: { id: tenantId },
      data: {
        status: newStatus,
        archivedAt: newStatus === "ARCHIVED" ? now : null,
      },
    });
    await audit({
      tenantId,
      actorId: user.id,
      actorRole: user.platformRole,
      action: `tenant.${action}`,
      entity: "Tenant",
      entityId: tenantId,
      before: { status: tenant.status },
      after: { status: updated.status },
    }, tx);
  });
  revalidatePath("/platform/tenants");
  revalidatePath(`/platform/tenants/${tenantId}`);
  return idleActionResult;
}

/**
 * Estado de la suscripción (ADR-086): es un registro comercial y NO corta el acceso por sí solo; para eso está
 * «Suspender empresa» (`changeTenantStatusAction`).
 */
export async function changeSubscriptionStatusAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const tenantId = toRecordId(formData.get("tenantId"));
  const next = String(formData.get("subscriptionStatus") ?? "") as SubscriptionStatus;
  if (!Object.values(SubscriptionStatus).includes(next)) return actionError("Seleccione el estado de la suscripción.");

  const db = getDb();
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, subscriptionStatus: true } });
  if (!tenant) return actionError("La empresa no existe.");
  if (tenant.subscriptionStatus === next) return actionOk("No había cambios.");

  await db.$transaction(async (tx) => {
    await tx.tenant.update({ where: { id: tenant.id }, data: { subscriptionStatus: next } });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "tenant.subscription_status",
      entity: "Tenant",
      entityId: tenant.id,
      before: { subscriptionStatus: tenant.subscriptionStatus },
      after: { subscriptionStatus: next },
    }, tx);
  });
  revalidatePath("/platform/tenants");
  revalidatePath(`/platform/tenants/${tenant.id}`);
  return actionOk("Estado de la suscripción guardado.");
}

export async function changeTenantPlanAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const tenantId = toRecordId(formData.get("tenantId"));
  const planCode = String(formData.get("planCode") ?? "") as TenantPlanCode;

  const db = getDb();
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    include: { plan: true },
  });
  if (!tenant) return actionError("La empresa no existe.");

  const newPlan = Object.values(TenantPlanCode).includes(planCode) ? await db.tenantPlan.findUnique({ where: { code: planCode } }) : null;
  if (!newPlan) return actionError("El plan no existe.");
  if (tenant.planId === newPlan.id) return idleActionResult;

  await db.$transaction(async (tx) => {
    await tx.tenant.update({
      where: { id: tenantId },
      data: { planId: newPlan.id },
    });
    await audit({
      tenantId,
      actorId: user.id,
      actorRole: user.platformRole,
      action: "tenant.change_plan",
      entity: "Tenant",
      entityId: tenantId,
      before: { plan: tenant.plan.code },
      after: { plan: planCode },
    }, tx);
  });
  revalidatePath("/platform/tenants");
  revalidatePath(`/platform/tenants/${tenantId}`);
  return idleActionResult;
}
