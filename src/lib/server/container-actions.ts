"use server";

import { AMOUNT_MESSAGE, parseAmount } from "@/lib/finance/amount";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/server/tenant-permissions";
import { canTransitionContainer, dateStampForStatus } from "@/lib/containers/lifecycle";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { chargeTime } from "@/lib/containers/clocks";
import { parseContainerDates, parseFreeDays } from "@/lib/containers/dates";
import type { ContainerStatus } from "@/generated/prisma";

const OPERATION_TYPES = ["IMPORTACION", "EXPORTACION", "TRANSITO", "REEXPORTACION", "MOVIMIENTO_NACIONAL"] as const;
const SIZES = ["S20", "S40", "S45", "OTRO"] as const;
const TYPES = ["SECO", "REFRIGERADO", "OPEN_TOP", "FLAT_RACK", "TANQUE", "ESPECIAL"] as const;
const CHARGE_TYPES = [
  "ALMACENAJE_PORTUARIO", "DEMURRAGE", "DETENTION", "RETENCION", "ESPERA",
  "STANDBY", "MANIOBRAS", "SOBRECOSTO", "REENTREGA", "REPROGRAMACION", "TERCEROS",
] as const;

const MANAGE_ROLES = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER"] as const;

function parseDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
const createSchema = z.object({
  reference: z.string().min(2).max(80),
  operationType: z.enum(OPERATION_TYPES),
  size: z.enum(SIZES).default("S40"),
  type: z.enum(TYPES).default("SECO"),
  containerNumber: z.string().max(20).optional(),
  shippingLine: z.string().max(80).optional(),
  terminal: z.string().max(80).optional(),
  booking: z.string().max(80).optional(),
  sealNumber: z.string().max(40).optional(),
  demurrageFreeDays: z.string().optional(),
  detentionFreeDays: z.string().optional(),
  returnDeadline: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

export async function createContainerAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    redirect(`/t/${tenantSlug}/containers`);
  }

  const parsed = createSchema.parse({
    reference: formData.get("reference"),
    operationType: formData.get("operationType"),
    size: formData.get("size") || "S40",
    type: formData.get("type") || "SECO",
    containerNumber: formData.get("containerNumber")?.toString()?.trim() || undefined,
    shippingLine: formData.get("shippingLine")?.toString()?.trim() || undefined,
    terminal: formData.get("terminal")?.toString()?.trim() || undefined,
    booking: formData.get("booking")?.toString()?.trim() || undefined,
    sealNumber: formData.get("sealNumber")?.toString()?.trim() || undefined,
    demurrageFreeDays: formData.get("demurrageFreeDays")?.toString() || undefined,
    detentionFreeDays: formData.get("detentionFreeDays")?.toString() || undefined,
    returnDeadline: formData.get("returnDeadline")?.toString() || undefined,
    notes: formData.get("notes")?.toString()?.trim() || undefined,
  });

  const created = await getDb().container.create({
    data: {
      tenantId: tenant.id,
      reference: parsed.reference,
      operationType: parsed.operationType,
      size: parsed.size,
      type: parsed.type,
      containerNumber: parsed.containerNumber ?? null,
      shippingLine: parsed.shippingLine ?? null,
      terminal: parsed.terminal ?? null,
      booking: parsed.booking ?? null,
      sealNumber: parsed.sealNumber ?? null,
      demurrageFreeDays: parseFreeDays(parsed.demurrageFreeDays ?? "") ?? null,
      detentionFreeDays: parseFreeDays(parsed.detentionFreeDays ?? "") ?? null,
      returnDeadline: parseDate(parsed.returnDeadline),
      notes: parsed.notes ?? null,
      status: "SOLICITUD_RECIBIDA",
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "container.create",
    entity: "Container",
    entityId: created.id,
    after: { reference: parsed.reference, operationType: parsed.operationType },
  });

  revalidatePath(`/t/${tenantSlug}/containers`);
  redirect(`/t/${tenantSlug}/containers/${created.id}`);
}

const transitionSchema = z.object({
  containerId: z.string().uuid(),
  nextStatus: z.string().min(2).max(40),
});

export async function transitionContainerAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    redirect(`/t/${tenantSlug}/containers`);
  }
  const parsed = transitionSchema.parse({
    containerId: formData.get("containerId"),
    nextStatus: formData.get("nextStatus"),
  });
  const nextStatus = parsed.nextStatus as ContainerStatus;

  const container = await getDb().container.findFirst({
    where: { id: parsed.containerId, tenantId: tenant.id },
  });
  if (!container) redirect(`/t/${tenantSlug}/containers`);

  // Validación determinista de la transición.
  if (!canTransitionContainer(container!.status, nextStatus)) {
    redirect(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  }

  const stampField = dateStampForStatus(nextStatus);
  await getDb().container.update({
    where: { id: parsed.containerId },
    data: {
      status: nextStatus,
      ...(stampField && !container![stampField] ? { [stampField]: new Date() } : {}),
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "container.transition",
    entity: "Container",
    entityId: parsed.containerId,
    before: { status: container!.status },
    after: { status: nextStatus },
  });

  revalidatePath(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  redirect(`/t/${tenantSlug}/containers/${parsed.containerId}`);
}

const RELEASE_STATES = ["PENDIENTE", "LIBERADO", "RECHAZADO", "RETENIDO"] as const;

const releaseSchema = z.object({
  containerId: z.string().uuid(),
  releaseStatus: z.enum(RELEASE_STATES),
  reason: z.string().max(500).optional(),
});

/**
 * Registra una excepción de liberación aduanera/portuaria del contenedor
 * (liberado / rechazado / retenido). El motivo queda auditado. Determinista;
 * no sustituye a la autoridad, solo registra el resultado verificado.
 */
export async function setContainerReleaseAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    redirect(`/t/${tenantSlug}/containers`);
  }
  const parsed = releaseSchema.parse({
    containerId: formData.get("containerId"),
    releaseStatus: formData.get("releaseStatus"),
    reason: formData.get("reason")?.toString()?.trim() || undefined,
  });

  const container = await getDb().container.findFirst({
    where: { id: parsed.containerId, tenantId: tenant.id },
    select: { id: true, releaseStatus: true },
  });
  if (!container) redirect(`/t/${tenantSlug}/containers`);

  await getDb().container.update({
    where: { id: parsed.containerId },
    data: { releaseStatus: parsed.releaseStatus },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "container.release.update",
    entity: "Container",
    entityId: parsed.containerId,
    before: { releaseStatus: container!.releaseStatus },
    after: { releaseStatus: parsed.releaseStatus, reason: parsed.reason ?? null },
  });

  revalidatePath(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  redirect(`/t/${tenantSlug}/containers/${parsed.containerId}`);
}

const chargeSchema = z.object({
  containerId: z.string().uuid(),
  type: z.enum(CHARGE_TYPES),
  freeDays: z.string().optional(),
  ratePerDay: z.string().refine((value) => parseAmount(value) !== null, AMOUNT_MESSAGE).optional(),
  currency: z.string().max(3).default("USD"),
  startAt: z.string().optional(),
  billable: z.boolean().default(true),
  notes: z.string().max(500).optional(),
});

export async function addContainerChargeAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    redirect(`/t/${tenantSlug}/containers`);
  }
  const parsed = chargeSchema.parse({
    containerId: formData.get("containerId"),
    type: formData.get("type"),
    freeDays: formData.get("freeDays")?.toString() || undefined,
    ratePerDay: formData.get("ratePerDay")?.toString() || undefined,
    currency: formData.get("currency")?.toString() || "USD",
    startAt: formData.get("startAt")?.toString() || undefined,
    billable: formData.get("billable") !== "off",
    notes: formData.get("notes")?.toString()?.trim() || undefined,
  });

  const container = await getDb().container.findFirst({
    where: { id: parsed.containerId, tenantId: tenant.id },
  });
  if (!container) redirect(`/t/${tenantSlug}/containers`);

  // Sin días propios, demora y detención toman los pactados del contenedor.
  const contracted =
    parsed.type === "DEMURRAGE"
      ? (container!.demurrageFreeDays ?? container!.freeDays)
      : parsed.type === "DETENTION"
        ? (container!.detentionFreeDays ?? container!.freeDays)
        : null;

  const created = await getDb().containerCharge.create({
    data: {
      tenantId: tenant.id,
      containerId: parsed.containerId,
      type: parsed.type,
      freeDays: parseFreeDays(parsed.freeDays ?? "") ?? contracted ?? 0,
      ratePerDay: parseAmount(parsed.ratePerDay),
      currency: parsed.currency,
      startAt: parseDate(parsed.startAt),
      billable: parsed.billable,
      notes: parsed.notes ?? null,
      status: "PROYECTADO",
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "container.charge.create",
    entity: "ContainerCharge",
    entityId: created.id,
    after: { type: parsed.type, billable: parsed.billable },
  });

  revalidatePath(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  redirect(`/t/${tenantSlug}/containers/${parsed.containerId}`);
}

const DATE_FIELDS = ["availableAt", "gateOutAt", "emptyReturnedAt"] as const;

/** Registra o corrige disponible, gate-out, devolución y días libres, con el antes y el después auditados (ADR-064). */
export async function saveContainerDatesAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) return actionError("Su rol no puede editar contenedores.");

  const read = (key: string) => String(formData.get(key) ?? "").trim();
  const containerId = z.string().uuid().safeParse(read("containerId"));
  if (!containerId.success) return actionError("Solicitud no válida.");
  const db = getDb();
  const container = await db.container.findFirst({ where: { id: containerId.data, tenantId: tenant.id } });
  if (!container) return actionError("El contenedor no existe.");

  if (DATE_FIELDS.some((key) => read(key) && !/^\d{4}-\d{2}-\d{2}$/.test(read(key)))) {
    return actionError("Hay una fecha no válida.");
  }
  const parsed = parseContainerDates(
    { availableAt: read("availableAt"), gateOutAt: read("gateOutAt"), emptyReturnedAt: read("emptyReturnedAt") },
    container,
    new Date(),
  );
  if ("error" in parsed) return actionError(parsed.error);
  const demurrageFreeDays = parseFreeDays(read("demurrageFreeDays"));
  const detentionFreeDays = parseFreeDays(read("detentionFreeDays"));
  if (demurrageFreeDays === undefined || detentionFreeDays === undefined) {
    return actionError("Los días libres deben ser un número entero entre 0 y 365.");
  }

  const data = { ...parsed.dates, demurrageFreeDays, detentionFreeDays };
  await db.container.updateMany({ where: { id: container.id, tenantId: tenant.id }, data });
  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "container.dates.update",
    entity: "Container",
    entityId: container.id,
    before: {
      availableAt: container.availableAt,
      gateOutAt: container.gateOutAt,
      emptyReturnedAt: container.emptyReturnedAt,
      demurrageFreeDays: container.demurrageFreeDays,
      detentionFreeDays: container.detentionFreeDays,
    },
    after: data,
  });

  revalidatePath(`/t/${tenantSlug}/containers/${container.id}`);
  return actionOk("Fechas guardadas.");
}

/** Cierra un cargo con su monto real (el calculado, si no se escribe otro). */
export async function closeContainerChargeAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) return actionError("Su rol no puede cerrar cargos.");

  const chargeId = z.string().uuid().safeParse(formData.get("chargeId"));
  if (!chargeId.success) return actionError("Solicitud no válida.");
  const typed = String(formData.get("actualAmount") ?? "").trim();
  if (typed && parseAmount(typed) === null) return actionError(AMOUNT_MESSAGE);

  const db = getDb();
  const charge = await db.containerCharge.findFirst({
    where: { id: chargeId.data, tenantId: tenant.id },
    include: { container: true },
  });
  if (!charge) return actionError("El cargo no existe.");

  const now = new Date();
  const computed = chargeTime(
    { ...charge, ratePerDay: charge.ratePerDay === null ? null : Number(charge.ratePerDay) },
    charge.container,
    now,
  );
  const actualAmount = typed ? parseAmount(typed) : (computed?.amount ?? null);
  if (actualAmount === null) return actionError("No se puede calcular el monto (falta fecha o tarifa). Escriba el monto real.");
  const clockEnd =
    charge.type === "DEMURRAGE"
      ? charge.container.gateOutAt
      : charge.type === "DETENTION"
        ? charge.container.emptyReturnedAt
        : null;

  const closed = await db.containerCharge.updateMany({
    where: { id: charge.id, tenantId: tenant.id, status: { in: ["PROYECTADO", "EN_CURSO"] } },
    data: {
      status: "CERRADO",
      endAt: charge.endAt ?? clockEnd ?? now,
      projectedAmount: computed?.amount ?? null,
      actualAmount,
    },
  });
  if (closed.count === 0) return actionError("El cargo ya estaba cerrado.");
  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "container.charge.close",
    entity: "ContainerCharge",
    entityId: charge.id,
    before: { status: charge.status },
    after: { status: "CERRADO", actualAmount: String(actualAmount) },
  });

  revalidatePath(`/t/${tenantSlug}/containers/${charge.containerId}`);
  return actionOk("Cargo cerrado.");
}
