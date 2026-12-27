"use server";

import { toRecordId } from "@/lib/ids";
import { parseForm } from "@/lib/catalog/form";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { choice, optionalText, requiredText } from "@/lib/server/form-schemas";
import { AMOUNT_MESSAGE, parseAmount } from "@/lib/finance/amount";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { BILLED_TRIP_MESSAGE, lockBilledTrip } from "@/lib/server/billed-trip";
import { CHARGE_SIDES, VOIDED_CHARGE_PREFIX, chargeEntry, isVoidedCharge } from "@/lib/containers/charge-entry";
import { BILLING_CURRENCY, isBillableIncome } from "@/lib/finance/billing";
import { escapeLikePattern } from "@/lib/server/like";
import { containerChargeLabel } from "@/lib/ui/containers";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/domain/tenant-permissions";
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


function parseDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
const containerShape = {
  reference: requiredText("la referencia", 2, 80),
  operationType: choice(OPERATION_TYPES, "el tipo de operación"),
  size: z.enum(SIZES).default("S40"),
  type: z.enum(TYPES).default("SECO"),
  containerNumber: optionalText("el número de contenedor", 20),
  shippingLine: optionalText("la naviera", 80),
  terminal: optionalText("la terminal", 80),
  booking: optionalText("el booking", 80),
  billOfLading: optionalText("el BL", 80),
  sealNumber: optionalText("el sello", 40),
  returnDeadline: z.string().optional(),
  notes: optionalText("las observaciones", 1000),
  customerAccountId: z.string().uuid("Seleccione un cliente de la lista.").optional(),
  tripReference: optionalText("la referencia del viaje", 40),
};
const createSchema = z.object({
  ...containerShape,
  demurrageFreeDays: z.string().optional(),
  detentionFreeDays: z.string().optional(),
});
const updateSchema = z.object({ containerId: z.string().uuid(), ...containerShape });

type ContainerLinks =
  | { ok: false; field: "customerAccountId" | "tripReference"; error: string }
  | { ok: true; data: { customerAccountId: string | null; tripId: string | null } };

/** Cliente y viaje del formulario, comprobados contra la empresa. Sin cliente elegido se toma el del viaje. */
async function resolveContainerLinks(
  tenantId: string,
  customerAccountId: string | undefined,
  tripReference: string | undefined,
): Promise<ContainerLinks> {
  const db = getDb();
  const customer = customerAccountId
    ? await db.customerAccount.findFirst({ where: { id: customerAccountId, tenantId }, select: { id: true } })
    : null;
  if (customerAccountId && !customer) return { ok: false, field: "customerAccountId", error: "El cliente no existe en su empresa." };
  const trip = tripReference
    ? await db.trip.findFirst({
        where: { tenantId, reference: { equals: escapeLikePattern(tripReference), mode: "insensitive" } },
        select: { id: true, customerAccountId: true },
      })
    : null;
  if (tripReference && !trip) return { ok: false, field: "tripReference", error: "El viaje no existe en su empresa." };
  if (trip && customer && trip.customerAccountId !== customer.id) return { ok: false, field: "tripReference", error: "Ese viaje es de otro cliente." };
  return { ok: true, data: { customerAccountId: customer?.id ?? trip?.customerAccountId ?? null, tripId: trip?.id ?? null } };
}

export async function createContainerAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    return actionError("Su rol no puede registrar contenedores.");
  }

  const form = parseForm(createSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;
  const links = await resolveContainerLinks(tenant.id, parsed.customerAccountId, parsed.tripReference);
  if (!links.ok) return actionError(links.error, { fieldErrors: { [links.field]: links.error } });

  let created;
  try {
    created = await getDb().$transaction(async (tx) => {
      const container = await tx.container.create({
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
          billOfLading: parsed.billOfLading ?? null,
          sealNumber: parsed.sealNumber ?? null,
          ...links.data,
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
        entityId: container.id,
        after: { reference: parsed.reference, operationType: parsed.operationType },
      }, tx);
      return container;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const message = "Ya existe un contenedor con esa referencia.";
    return actionError(message, { fieldErrors: { reference: message } });
  }

  revalidatePath(`/t/${tenantSlug}/containers`);
  redirect(`/t/${tenantSlug}/containers/${created.id}`);
}

/** Corrige los datos del registro. Fechas, estado, liberación y cargos tienen su propia acción. */
export async function updateContainerAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) return actionError("Su rol no puede editar contenedores.");

  formData.set("containerId", toRecordId(formData.get("containerId")));
  const form = parseForm(updateSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { containerId, customerAccountId, tripReference, returnDeadline, ...fields } = form.data;

  const db = getDb();
  const container = await db.container.findFirst({ where: { id: containerId, tenantId: tenant.id } });
  if (!container) return actionError("El contenedor no existe en su empresa.");
  const links = await resolveContainerLinks(tenant.id, customerAccountId, tripReference);
  if (!links.ok) return actionError(links.error, { fieldErrors: { [links.field]: links.error } });

  const data = {
    reference: fields.reference,
    operationType: fields.operationType,
    size: fields.size,
    type: fields.type,
    containerNumber: fields.containerNumber ?? null,
    shippingLine: fields.shippingLine ?? null,
    terminal: fields.terminal ?? null,
    booking: fields.booking ?? null,
    billOfLading: fields.billOfLading ?? null,
    sealNumber: fields.sealNumber ?? null,
    returnDeadline: parseDate(returnDeadline),
    notes: fields.notes ?? null,
    ...links.data,
  };
  try {
    await db.$transaction(async (tx) => {
      await tx.container.updateMany({ where: { id: container.id, tenantId: tenant.id }, data });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "container.update",
        entity: "Container",
        entityId: container.id,
        before: Object.fromEntries(Object.keys(data).map((key) => [key, container[key as keyof typeof data]])),
        after: data,
      }, tx);
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const message = "Ya existe un contenedor con esa referencia.";
    return actionError(message, { fieldErrors: { reference: message } });
  }

  revalidatePath(`/t/${tenantSlug}/containers`);
  revalidatePath(`/t/${tenantSlug}/containers/${container.id}`);
  return actionOk("Contenedor actualizado.");
}

const transitionSchema = z.object({
  containerId: z.string().uuid(),
  nextStatus: z.string().min(2).max(40),
});

export async function transitionContainerAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    redirect(`/t/${tenantSlug}/containers`);
  }
  const form = transitionSchema.safeParse({
    containerId: toRecordId(formData.get("containerId")),
    nextStatus: formData.get("nextStatus"),
  });
  if (!form.success) return actionError("Elija el nuevo estado.");
  const parsed = form.data;
  const nextStatus = parsed.nextStatus as ContainerStatus;

  const container = await getDb().container.findFirst({
    where: { id: parsed.containerId, tenantId: tenant.id },
  });
  if (!container) return actionError("El contenedor no existe en su empresa.");

  // Validación determinista de la transición.
  if (!canTransitionContainer(container.status, nextStatus)) {
    redirect(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  }

  const stampField = dateStampForStatus(nextStatus);
  await getDb().$transaction(async (tx) => {
    await tx.container.update({
      where: { id: parsed.containerId },
      data: {
        status: nextStatus,
        ...(stampField && !container[stampField] ? { [stampField]: new Date() } : {}),
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "container.transition",
      entity: "Container",
      entityId: parsed.containerId,
      before: { status: container.status },
      after: { status: nextStatus },
    }, tx);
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
export async function setContainerReleaseAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    redirect(`/t/${tenantSlug}/containers`);
  }
  const form = releaseSchema.safeParse({
    containerId: toRecordId(formData.get("containerId")),
    releaseStatus: formData.get("releaseStatus"),
    reason: formData.get("reason")?.toString()?.trim() || undefined,
  });
  if (!form.success) return actionError("Revise el estado de liberación y el motivo (hasta 500 caracteres).");
  const parsed = form.data;

  const container = await getDb().container.findFirst({
    where: { id: parsed.containerId, tenantId: tenant.id },
    select: { id: true, releaseStatus: true },
  });
  if (!container) return actionError("El contenedor no existe en su empresa.");

  await getDb().$transaction(async (tx) => {
    await tx.container.update({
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
      before: { releaseStatus: container.releaseStatus },
      after: { releaseStatus: parsed.releaseStatus, reason: parsed.reason ?? null },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  redirect(`/t/${tenantSlug}/containers/${parsed.containerId}`);
}

const chargeSchema = z.object({
  containerId: z.string().uuid(),
  type: choice(CHARGE_TYPES, "el tipo de cargo"),
  freeDays: z.string().optional(),
  ratePerDay: z.string().refine((value) => parseAmount(value) !== null, AMOUNT_MESSAGE).optional(),
  currency: z.string().trim().refine((value) => value.toUpperCase() === "USD", "Los montos se registran en USD.").optional(),
  startAt: z.string().optional(),
  billable: z.boolean().default(true),
  notes: optionalText("las observaciones", 500),
});

export async function addContainerChargeAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) {
    return actionError("Su rol no puede registrar cargos.");
  }
  formData.set("containerId", toRecordId(formData.get("containerId")));
  const form = parseForm(chargeSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const container = await getDb().container.findFirst({
    where: { id: parsed.containerId, tenantId: tenant.id },
  });
  if (!container) return actionError("El contenedor no existe en su empresa.");

  // Sin días propios, demora y detención toman los pactados del contenedor.
  const contracted =
    parsed.type === "DEMURRAGE"
      ? (container.demurrageFreeDays ?? container.freeDays)
      : parsed.type === "DETENTION"
        ? (container.detentionFreeDays ?? container.freeDays)
        : null;

  await getDb().$transaction(async (tx) => {
    const created = await tx.containerCharge.create({
      data: {
        tenantId: tenant.id,
        containerId: parsed.containerId,
        type: parsed.type,
        freeDays: parseFreeDays(parsed.freeDays ?? "") ?? contracted ?? 0,
        ratePerDay: parseAmount(parsed.ratePerDay),
        currency: "USD",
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
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/containers/${parsed.containerId}`);
  return actionOk("Cargo registrado.");
}

const DATE_FIELDS = ["availableAt", "gateOutAt", "emptyReturnedAt"] as const;

/** Registra o corrige disponible, gate-out, devolución y días libres, con el antes y el después auditados (ADR-064). */
export async function saveContainerDatesAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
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
  await db.$transaction(async (tx) => {
    await tx.container.updateMany({ where: { id: container.id, tenantId: tenant.id }, data });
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
    }, tx);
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
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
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

  const closed = await db.$transaction(async (tx) => {
    const result = await tx.containerCharge.updateMany({
      where: { id: charge.id, tenantId: tenant.id, status: { in: ["PROYECTADO", "EN_CURSO"] } },
      data: {
        status: "CERRADO",
        endAt: charge.endAt ?? clockEnd ?? now,
        projectedAmount: computed?.amount ?? null,
        actualAmount,
      },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "container.charge.close",
      entity: "ContainerCharge",
      entityId: charge.id,
      before: { status: charge.status },
      after: { status: "CERRADO", actualAmount: String(actualAmount) },
    }, tx);
    return true;
  });
  if (!closed) return actionError("El cargo ya estaba cerrado.");

  revalidatePath(`/t/${tenantSlug}/containers/${charge.containerId}`);
  return actionOk("Cargo cerrado.");
}

const transferSchema = z.object({
  chargeId: z.string().uuid(),
  side: choice(CHARGE_SIDES, "si se cobra o se paga"),
  tripReference: requiredText("la referencia del viaje", 1, 40),
});

/**
 * Pasa un cargo cerrado a las cuentas de un viaje, como ingreso o como costo (FIN-05). El cargo queda «conciliado»
 * y no se puede pasar dos veces; si se anula la línea, la corrección se registra en Finanzas.
 */
export async function transferContainerChargeAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.finance.manage");
  await requireModuleEnabled(tenant.id, "containers");
  await requireModuleEnabled(tenant.id, "finance");
  if (!hasPermission(membership.role, "tenant.finance.manage")) return actionError("Su rol no puede registrar líneas financieras.");

  const form = parseForm(transferSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { chargeId, side, tripReference } = form.data;

  const db = getDb();
  const charge = await db.containerCharge.findFirst({
    where: { id: chargeId, tenantId: tenant.id },
    include: { container: { select: { id: true, reference: true, tripId: true } } },
  });
  if (!charge) return actionError("El cargo no existe.");
  if (charge.status !== "CERRADO") return actionError("Solo se pasa al viaje un cargo cerrado que no se haya pasado antes.");
  const amount = charge.actualAmount;
  if (!amount || Number(amount) <= 0) return actionError("El cargo no tiene monto que registrar.");
  if (charge.currency !== BILLING_CURRENCY) return actionError(`Los montos se registran en ${BILLING_CURRENCY}.`);

  const trip = await db.trip.findFirst({
    where: { tenantId: tenant.id, reference: { equals: escapeLikePattern(tripReference), mode: "insensitive" } },
    select: { id: true, reference: true },
  });
  if (!trip) return actionError("El viaje no existe en su empresa.");

  const { kind, category } = chargeEntry(charge.type, side);
  const billable = kind === "INGRESO";
  const outcome = await db.$transaction(async (tx) => {
    if (isBillableIncome({ kind, category, billable }) && (await lockBilledTrip(tx, tenant.id, trip.id))) return "billed";
    // Condicional a que siga cerrado y con el mismo monto: dos pestañas registran una sola línea, y un cargo
    // anulado entre la lectura y esta escritura no llega a las cuentas.
    const claimed = await tx.containerCharge.updateMany({
      where: { id: charge.id, tenantId: tenant.id, status: "CERRADO", actualAmount: amount },
      data: { status: "CONCILIADO" },
    });
    if (claimed.count === 0) return "taken";
    const entry = await tx.tripFinancialEntry.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        kind,
        category,
        amount,
        currency: BILLING_CURRENCY,
        billable,
        notes: `Contenedor ${charge.container.reference} · ${containerChargeLabel[charge.type]}`,
        createdById: user.id,
      },
    });
    if (!charge.container.tripId) {
      await tx.container.updateMany({ where: { id: charge.container.id, tenantId: tenant.id }, data: { tripId: trip.id } });
    }
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "container.charge.transfer",
      entity: "ContainerCharge",
      entityId: charge.id,
      before: { status: "CERRADO" },
      after: { status: "CONCILIADO", tripId: trip.id, entryId: entry.id, kind, category, amount: Number(amount) },
    }, tx);
    return "saved";
  });
  if (outcome === "billed") return actionError(BILLED_TRIP_MESSAGE);
  if (outcome === "taken") return actionError("Ese cargo ya se pasó al viaje o se anuló. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/containers/${charge.containerId}`);
  revalidatePath(`/t/${tenantSlug}/finance`);
  return actionOk(`Registrado en el viaje ${trip.reference}.`);
}

const voidSchema = z.object({
  chargeId: z.string().uuid(),
  reason: requiredText("el motivo de la anulación", 3, 200),
});

/**
 * Anula un cargo que todavía no está en las cuentas de un viaje. No se borra: queda cerrado en cero con el motivo
 * (no hay un estado propio en la base), y así no se puede pasar al viaje ni volver a cerrar.
 */
export async function voidContainerChargeAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(tenant.id, "containers");
  if (!hasPermission(membership.role, "tenant.containers.manage")) return actionError("Su rol no puede anular cargos.");

  formData.set("chargeId", toRecordId(formData.get("chargeId")));
  const form = parseForm(voidSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { chargeId, reason } = form.data;

  const db = getDb();
  const charge = await db.containerCharge.findFirst({ where: { id: chargeId, tenantId: tenant.id } });
  if (!charge) return actionError("El cargo no existe.");
  const transferred = "Ese cargo ya está en las cuentas del viaje; la corrección se registra en Finanzas.";
  if (charge.status === "CONCILIADO") return actionError(transferred);
  if (isVoidedCharge(charge)) return actionError("El cargo ya está anulado.");

  const voided = await db.$transaction(async (tx) => {
    const result = await tx.containerCharge.updateMany({
      where: { id: charge.id, tenantId: tenant.id, status: { not: "CONCILIADO" } },
      data: {
        status: "CERRADO",
        actualAmount: "0",
        billable: false,
        endAt: charge.endAt ?? new Date(),
        notes: [`${VOIDED_CHARGE_PREFIX}${reason}`, charge.notes].filter(Boolean).join(" · "),
      },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "container.charge.void",
      entity: "ContainerCharge",
      entityId: charge.id,
      before: {
        status: charge.status,
        actualAmount: charge.actualAmount === null ? null : String(charge.actualAmount),
        billable: charge.billable,
      },
      after: { status: "CERRADO", actualAmount: "0", reason },
    }, tx);
    return true;
  });
  if (!voided) return actionError(transferred);

  revalidatePath(`/t/${tenantSlug}/containers/${charge.containerId}`);
  return actionOk("Cargo anulado.");
}
