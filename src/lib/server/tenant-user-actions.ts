"use server";

import { toRecordId } from "@/lib/ids";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { parseForm } from "@/lib/catalog/form";
import { actionError, type ActionResult, idleActionResult } from "@/lib/server/action-result";
import { choice, optionalText, requiredEmail, requiredText } from "@/lib/server/form-schemas";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { TenantRole } from "@/generated/prisma";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { hashPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { assertWithinPlanLimit, PlanLimitError } from "@/lib/server/plan-limits";
import { logger } from "@/lib/server/logger";
import {
  MembershipRuleError,
  evaluateMembershipChange,
  type MembershipDenialCode,
} from "@/lib/server/membership-rules";
import { canAdminCreateUserDirectly } from "@/lib/server/account-claim-rules";
import { generateUnusablePassword } from "@/lib/server/password-reset";
import { consumeOnboardingMailQuota, sendMemberWelcomeMail } from "@/lib/server/welcome-mail";
import { tenantRoleLabel } from "@/lib/ui/status";

const usersPath = (tenantSlug: string) => `/t/${tenantSlug}/admin/users`;

/**
 * Registra el intento denegado (log de seguridad + auditoria) y vuelve al
 * listado con un codigo de error. El rol del actor se valida SIEMPRE aqui, en
 * el servidor: la UI oculta el rol de propietario pero eso no es una barrera.
 */
async function denyMembershipChange(args: {
  tenantId: string;
  tenantSlug: string;
  actorId: string;
  actorRole: TenantRole;
  code: MembershipDenialCode;
  membershipId?: string;
  attemptedRole?: string;
}): Promise<never> {
  logger.security("tenant.membership.change_denied", {
    service: "tenant-users",
    tenantId: args.tenantId,
    userId: args.actorId,
    role: args.actorRole,
    outcome: args.code,
  });
  await audit({
    tenantId: args.tenantId,
    actorId: args.actorId,
    actorRole: args.actorRole,
    action: "user.change_denied",
    entity: "TenantMembership",
    entityId: args.membershipId ?? null,
    after: { code: args.code, attemptedRole: args.attemptedRole ?? null },
  });
  redirect(`${usersPath(args.tenantSlug)}?error=${args.code.toLowerCase()}`);
}

const ASSIGNABLE_ROLES = [
  "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER",
  "SUPERVISOR", "FINANCE", "COMPLIANCE", "MAINTENANCE", "CUSTOMER_SERVICE", "AUDITOR",
] as const;

const createUserSchema = z.object({
  name: requiredText("el nombre", 2, 100),
  email: requiredEmail("el correo", 200),
  role: choice(ASSIGNABLE_ROLES, "el rol"),
});

export async function createTenantUserAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.manage");
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const form = parseForm(createUserSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const role: TenantRole = parsed.role;

  const decision = evaluateMembershipChange({
    actor: { userId: user.id, role: membership.role },
    next: { role, active: true },
  });
  if (!decision.ok) {
    return denyMembershipChange({
      tenantId: tenant.id,
      tenantSlug,
      actorId: user.id,
      actorRole: membership.role,
      code: decision.code,
      attemptedRole: role,
    });
  }

  const db = getDb();
  const normalizedEmail = parsed.email.toLowerCase().trim();

  // Cuenta nueva = correo saliente: se limita por tenant para que un administrador
  // no use el dominio de la plataforma como relay de spam o phishing.
  const alreadyExists = await db.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } });

  // "Crear" nunca agrega roles a quien YA es miembro de este tenant (incluido el propio
  // actor o un propietario): el unique es (tenant, usuario, rol) y una segunda membresia
  // permitiria autoconcederse roles o eludir la proteccion de propietarios. Para cambiar
  // un rol existente se usa la edicion, que si aplica evaluateMembershipChange con destino.
  if (alreadyExists) {
    const alreadyMember = await db.tenantMembership.findFirst({
      where: { tenantId: tenant.id, userId: alreadyExists.id },
      select: { id: true },
    });
    if (alreadyMember) redirect(`${usersPath(tenantSlug)}?error=already_member`);
  }

  // D6 / SEG-01: un correo que ya tiene cuenta (de esta u otra empresa, o de la plataforma) NUNCA se vincula desde
  // aquí: la persona acepta una invitación con su propia sesión. Así una empresa no puede tocar la identidad de otra
  // ni revelar quién tiene cuenta.
  if (!canAdminCreateUserDirectly({ exists: Boolean(alreadyExists) })) {
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "user.create_denied_account_exists",
      entity: "User",
      entityId: null,
    });
    redirect(`${usersPath(tenantSlug)}?error=account_exists`);
  }

  if (!(await consumeOnboardingMailQuota(tenant.id))) {
    redirect(`${usersPath(tenantSlug)}?error=rate_limited`);
  }

  // El administrador nunca elige la contraseña de otra persona: la cuenta nace con una aleatoria que nadie conoce y
  // la persona define la suya con un enlace de un solo uso.
  const passwordHash = await hashPassword(generateUnusablePassword());

  const createAccount = () => db.$transaction(async (tx) => {
    // AUTZ-06: bloquea la empresa antes de contar; un correo con invitación pendiente usa su propio cupo.
    await assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "users", adding: 1, ignoreInvitationEmail: normalizedEmail });
    // Revalida dentro de la transacción: otro alta con el mismo correo pudo ganar la carrera.
    if (await tx.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } })) return null;
    const account = await tx.user.create({
      data: { name: parsed.name, email: normalizedEmail, passwordHash, emailVerified: false },
    });
    await tx.tenantMembership.create({ data: { tenantId: tenant.id, userId: account.id, role } });
    // La constancia entra con la cuenta: queda registrada aunque el correo de abajo falle o la función se corte.
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "user.create",
      entity: "User",
      entityId: account.id,
      after: { name: parsed.name, email: normalizedEmail, role, newAccount: true },
    }, tx);
    return account;
  });
  let created: Awaited<ReturnType<typeof createAccount>>;
  try {
    created = await createAccount();
  } catch (error) {
    if (error instanceof PlanLimitError) return actionError(error.message, { values: form.data });
    throw error;
  }
  if (!created) redirect(`${usersPath(tenantSlug)}?error=account_exists`);
  const account = created;

  let welcomeFailed = false;
  const result = await sendMemberWelcomeMail({
    tenantId: tenant.id,
    tenantName: tenant.name,
    userId: account.id,
    to: normalizedEmail,
    userName: parsed.name,
    roleLabel: tenantRoleLabel[role] ?? role,
    invitedBy: user.name,
  });
  if (!result.ok) {
    // La cuenta ya esta creada: no se aborta. Queda en log, auditoria y en el
    // parametro `warning` del listado. Recuperable con "Recuperar contraseña".
    welcomeFailed = true;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "user.welcome_email_failed",
      entity: "User",
      entityId: account.id,
      after: { errorCode: result.code },
    });
  }

  revalidatePath(usersPath(tenantSlug));
  redirect(welcomeFailed ? `${usersPath(tenantSlug)}?warning=welcome_email_failed` : usersPath(tenantSlug));
}

const updateUserSchema = z.object({
  name: requiredText("el nombre", 2, 100),
  role: choice(ASSIGNABLE_ROLES, "el rol"),
  active: z.boolean(),
});

export async function updateTenantUserAction(
  tenantSlug: string, membershipId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  membershipId = toRecordId(membershipId);
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.manage");
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const form = parseForm(updateUserSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const role: TenantRole = parsed.role;

  const db = getDb();
  const found = await db.tenantMembership.findFirst({ where: { id: membershipId, tenantId: tenant.id }, select: { id: true } });
  if (!found) return actionError("El usuario no existe en su empresa.");
  try {
    await db.$transaction(async (tx) => {
      // AUTZ-06: reactivar ocupa un cupo del plan. La empresa se bloquea antes que las membresías.
      const current = await tx.tenantMembership.findFirst({ where: { id: membershipId, tenantId: tenant.id }, select: { active: true } });
      if (parsed.active && current && !current.active) {
        await assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "users", adding: 1 });
      }
      // Bloquea los propietarios activos: dos cambios simultaneos no pueden dejar
      // al tenant sin propietario (cada uno vera al otro ya aplicado).
      const owners = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM tenant_memberships
        WHERE tenant_id = ${tenant.id}::uuid AND role = 'TENANT_OWNER' AND active = true
        FOR UPDATE`;

      const target = await tx.tenantMembership.findFirstOrThrow({
        where: { id: membershipId, tenantId: tenant.id },
        include: { user: true },
      });

      const decision = evaluateMembershipChange({
        actor: { userId: user.id, role: membership.role },
        target: { userId: target.userId, role: target.role, active: target.active },
        next: { role, active: parsed.active },
        activeOwnerCount: owners.length,
      });
      if (!decision.ok) throw new MembershipRuleError(decision.code);

      // `User` es global: si la persona tambien pertenece a otro tenant (o es de
      // plataforma) este tenant no puede renombrarla.
      let canRename = !target.user.platformRole;
      if (canRename) {
        const otherTenants = await tx.tenantMembership.count({
          where: { userId: target.userId, tenantId: { not: tenant.id } },
        });
        const otherCustomerLinks = await tx.customerMembership.count({
          where: { userId: target.userId, tenantId: { not: tenant.id } },
        });
        canRename = otherTenants === 0 && otherCustomerLinks === 0;
      }

      if (canRename) {
        await tx.user.update({ where: { id: target.userId }, data: { name: parsed.name } });
      }
      await tx.tenantMembership.update({
        where: { id: membershipId },
        data: { role, active: parsed.active },
      });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "user.update",
        entity: "TenantMembership",
        entityId: membershipId,
        before: { name: target.user.name, role: target.role, active: target.active },
        after: { ...parsed, nameUpdated: canRename },
      }, tx);
    });
  } catch (error) {
    if (error instanceof MembershipRuleError) {
      return denyMembershipChange({
        tenantId: tenant.id,
        tenantSlug,
        actorId: user.id,
        actorRole: membership.role,
        code: error.code,
        membershipId,
        attemptedRole: role,
      });
    }
    if (error instanceof PlanLimitError) return actionError(error.message, { values: { name: parsed.name, role } });
    throw error;
  }

  revalidatePath(usersPath(tenantSlug));
  redirect(usersPath(tenantSlug));
}

export async function toggleMembershipAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const membershipId = toRecordId(formData.get("membershipId"));
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.manage");
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const db = getDb();
  let target;
  try {
    target = await db.$transaction(async (tx) => {
      // AUTZ-06: reactivar ocupa un cupo del plan. La empresa se bloquea antes que las membresías.
      const before = await tx.tenantMembership.findFirst({ where: { id: membershipId, tenantId: tenant.id }, select: { active: true } });
      if (before && !before.active) await assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "users", adding: 1 });
      const owners = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM tenant_memberships
        WHERE tenant_id = ${tenant.id}::uuid AND role = 'TENANT_OWNER' AND active = true
        FOR UPDATE`;

      const current = await tx.tenantMembership.findFirst({
        where: { id: membershipId, tenantId: tenant.id },
      });
      if (!current) return null;

      const decision = evaluateMembershipChange({
        actor: { userId: user.id, role: membership.role },
        target: { userId: current.userId, role: current.role, active: current.active },
        next: { role: current.role, active: !current.active },
        activeOwnerCount: owners.length,
      });
      if (!decision.ok) throw new MembershipRuleError(decision.code);

      await tx.tenantMembership.update({
        where: { id: membershipId },
        data: { active: !current.active },
      });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: current.active ? "user.deactivate" : "user.activate",
        entity: "TenantMembership",
        entityId: membershipId,
        before: { active: current.active },
        after: { active: !current.active },
      }, tx);
      return current;
    });
  } catch (error) {
    if (error instanceof MembershipRuleError) {
      return denyMembershipChange({
        tenantId: tenant.id,
        tenantSlug,
        actorId: user.id,
        actorRole: membership.role,
        code: error.code,
        membershipId,
      });
    }
    if (error instanceof PlanLimitError) return actionError(error.message);
    throw error;
  }

  if (!target) return actionError("El usuario no existe en su empresa.");

  revalidatePath(usersPath(tenantSlug));
  return idleActionResult;
}

const createDriverSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(20),
  license: z.string().min(2).max(50),
  phone: z.string().max(30).optional(),
});

export async function createDriverAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");
  // Un dato invalido o un codigo repetido vuelve al formulario con un aviso (antes terminaba en la pagina de error).
  const result = createDriverSchema.safeParse({
    name: String(formData.get("name") ?? "").trim(),
    code: String(formData.get("code") ?? "").trim(),
    license: String(formData.get("license") ?? "").trim(),
    phone: formData.get("phone")?.toString()?.trim() || undefined,
  });
  if (!result.success) redirect(`/t/${tenantSlug}/admin/drivers/new?error=datos`);
  const parsed = result.data;

  const db = getDb();
  try {
    await db.$transaction(async (tx) => {
      await assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "drivers", adding: 1 });
      const driver = await tx.driver.create({
        data: {
          tenantId: tenant.id,
          name: parsed.name,
          code: parsed.code,
          license: parsed.license,
          phone: parsed.phone || null,
          status: "AVAILABLE",
        },
      });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "driver.create",
        entity: "Driver",
        entityId: driver.id,
        after: parsed,
      }, tx);
    });
  } catch (error) {
    if (isUniqueViolation(error)) redirect(`/t/${tenantSlug}/admin/drivers/new?error=codigo`);
    if (error instanceof PlanLimitError) redirect(`/t/${tenantSlug}/admin/drivers/new?error=limite`);
    throw error;
  }

  revalidatePath(`/t/${tenantSlug}/admin/drivers`);
  redirect(`/t/${tenantSlug}/admin/drivers`);
}

const updateDriverSchema = z.object({
  name: requiredText("el nombre", 2, 100),
  license: requiredText("la licencia", 2, 50),
  phone: optionalText("el teléfono", 30),
  status: choice(["AVAILABLE", "ON_TRIP", "OFF_DUTY", "INACTIVE"], "el estado"),
});

export async function updateDriverAction(
  tenantSlug: string, driverId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  driverId = toRecordId(driverId);
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");
  const form = parseForm(updateDriverSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const existing = await db.driver.findFirst({
    where: { id: driverId, tenantId: tenant.id },
  });
  if (!existing) return actionError("El conductor no existe en su empresa.");

  // DB-06: inactivar exige que no queden viajes abiertos. Se cuenta con la fila del conductor bloqueada (el mismo
  // candado que toma la asignación) para ver el viaje que se esté confirmando a la vez.
  const save = () => db.$transaction(async (tx) => {
    // AUTZ-06: reactivar un conductor ocupa un cupo del plan. La empresa se bloquea antes que la ficha.
    if (existing.status === "INACTIVE" && parsed.status !== "INACTIVE") {
      await assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "drivers", adding: 1 });
    }
    await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driverId}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    if (parsed.status === "INACTIVE") {
      const open = await tx.trip.count({
        where: { tenantId: tenant.id, driverId, status: { notIn: [...TERMINAL_TRIP_STATUSES] } },
      });
      if (open > 0) return true;
    }
    await tx.driver.updateMany({
      where: { id: driverId, tenantId: tenant.id },
      data: { name: parsed.name, license: parsed.license, phone: parsed.phone || null, status: parsed.status },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.update",
      entity: "Driver",
      entityId: driverId,
      before: { name: existing.name, license: existing.license, status: existing.status },
      after: parsed,
    }, tx);
    return false;
  });
  let busy: boolean;
  try {
    busy = await save();
  } catch (error) {
    if (!(error instanceof PlanLimitError)) throw error;
    return actionError(error.message, {
      fieldErrors: { status: error.message },
      values: { name: parsed.name, license: parsed.license, phone: parsed.phone ?? "", status: parsed.status },
    });
  }
  if (busy) {
    const message = "El conductor tiene viajes abiertos: reasígnelos o ciérrelos antes de marcarlo como inactivo.";
    return actionError(message, {
      fieldErrors: { status: message },
      values: { name: parsed.name, license: parsed.license, phone: parsed.phone ?? "", status: parsed.status },
    });
  }

  revalidatePath(`/t/${tenantSlug}/admin/drivers`);
  redirect(`/t/${tenantSlug}/admin/drivers`);
}
