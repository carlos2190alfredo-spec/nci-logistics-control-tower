"use server";

import { toRecordId } from "@/lib/ids";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { BASE_CATEGORY, BILLING_CURRENCY, MAX_RATE_MINOR, formatMinor, minorToPlain, parseMoneyToMinor, tripCharge } from "@/lib/finance/billing";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult, idleActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { BILLABLE_INCOME_WHERE, CHARGE_LINE_SELECT, toChargeLine } from "@/lib/server/billing-data";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { requireModuleEnabled } from "@/lib/server/modules";

/**
 * Tarifario y marca «facturado» (ADR-042). Cada acción se autoriza sola: permiso
 * `tenant.finance.manage` (propietario y administrador) + módulo `finance` encendido.
 * El tenant sale de la sesión; los ids que llegan del formulario se verifican contra él.
 * Ningún modelo de lenguaje interviene en un monto.
 */

const rateInputSchema = z.object({
  customerAccountId: z.string().uuid("Elija un cliente."),
  serviceTypeId: z.string().uuid("Elija un tipo de servicio."),
  amount: z.string({ error: "Indique la tarifa." }).trim().min(1, "Indique la tarifa."),
});

const markInputSchema = z.object({
  invoiceRef: z
    .string()
    .trim()
    .max(40, "La referencia admite hasta 40 caracteres.")
    .regex(/^[\p{L}\p{N} ._/#-]*$/u, "Use solo letras, números y . _ / # -")
    .optional(),
});

async function authorize(tenantSlug: string) {
  const ctx = await requireTenantPermission(tenantSlug, "tenant.finance.manage");
  await requireModuleEnabled(ctx.tenant.id, "finance");
  return ctx;
}

/** Crea la tarifa del par cliente × servicio o la actualiza (y la reactiva) si ya existe. */
export async function saveRateCardAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await authorize(tenantSlug);
  const parsed = parseForm(rateInputSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const amountMinor = parseMoneyToMinor(parsed.data.amount);
  if (amountMinor === null) {
    const message = "Use un monto positivo con hasta 2 decimales, p. ej. 1250.50 (máximo 1,000,000.00).";
    const values = Object.fromEntries(["customerAccountId", "serviceTypeId", "amount"].map((key) => [key, String(formData.get(key) ?? "")]));
    return actionError(message, { fieldErrors: { amount: message }, values });
  }
  const db = getDb();
  const [customer, service] = await Promise.all([
    db.customerAccount.findFirst({ where: { id: parsed.data.customerAccountId, tenantId: tenant.id }, select: { id: true, name: true } }),
    db.serviceType.findFirst({ where: { id: parsed.data.serviceTypeId, tenantId: tenant.id }, select: { id: true, name: true } }),
  ]);
  if (!customer) return actionError("El cliente no existe en su empresa.", { fieldErrors: { customerAccountId: "Elija un cliente de su empresa." } });
  if (!service) return actionError("El tipo de servicio no existe en su empresa.", { fieldErrors: { serviceTypeId: "Elija un tipo de servicio de su empresa." } });

  const where = { tenantId_customerAccountId_serviceTypeId: { tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: service.id } };
  const before = await db.rateCard.findUnique({ where, select: { amountMinor: true, active: true } });
  await db.$transaction(async (tx) => {
    const saved = await tx.rateCard.upsert({
      where,
      create: { tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: service.id, amountMinor, currency: BILLING_CURRENCY, createdById: user.id },
      update: { amountMinor, active: true },
    });
    await audit({
      tenantId: tenant.id, actorId: user.id, actorRole: membership.role,
      action: before ? "rate_card.update" : "rate_card.create", entity: "RateCard", entityId: saved.id,
      before: before ?? undefined, after: { customer: customer.name, service: service.name, amountMinor, currency: BILLING_CURRENCY },
    }, tx);
  });
  revalidatePath(`/t/${tenantSlug}/finance/billing`);
  return actionOk(`Tarifa de «${customer.name}» para «${service.name}» guardada.`);
}

/** Activa o desactiva una tarifa. Desactivada = el par queda «sin tarifa» (no se borra el historial). */
export async function setRateCardActiveAction(tenantSlug: string, rateCardId: string, active: boolean): Promise<ActionResult> {
  const { user, tenant, membership } = await authorize(tenantSlug);
  const updated = await getDb().$transaction(async (tx) => {
    const result = await tx.rateCard.updateMany({ where: { id: toRecordId(rateCardId), tenantId: tenant.id }, data: { active } });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id, actorId: user.id, actorRole: membership.role,
      action: active ? "rate_card.activate" : "rate_card.deactivate", entity: "RateCard", entityId: rateCardId,
    }, tx);
    return true;
  });
  if (!updated) return actionError("La tarifa no existe en su empresa.");
  revalidatePath(`/t/${tenantSlug}/finance/billing`);
  return idleActionResult;
}

/**
 * Marca un viaje CLOSED como facturado y congela lo que se cobra (`tripCharge`, ADR-081). Si el viaje no tiene línea
 * «Tarifa base», la crea desde la tarifa en la misma transacción, para que Rentabilidad diga la misma cifra. La fila
 * del viaje se bloquea: un doble clic, dos pestañas o una línea registrada a la vez se ordenan y dejan una sola marca
 * que cuadra con las líneas. Si cambió la tarifa entre la lista y el clic, se usa la vigente y queda en la auditoría.
 * Tras marcar redirige con `?aviso=` porque la fila deja de existir.
 */
export async function markTripBilledAction(tenantSlug: string, tripId: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await authorize(tenantSlug);
  const parsed = parseForm(markInputSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const db = getDb();
  const found = await db.trip.findFirst({ where: { id: toRecordId(tripId), tenantId: tenant.id }, select: { id: true } });
  if (!found) return actionError("El viaje no existe en su empresa.");

  const outcome = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM trips WHERE id = ${found.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const trip = await tx.trip.findFirstOrThrow({
      where: { id: found.id, tenantId: tenant.id },
      select: { id: true, reference: true, status: true, customerAccountId: true, serviceTypeId: true, billingMark: { select: { id: true } } },
    });
    if (trip.billingMark) return { notice: "ya-facturado" };
    if (trip.status !== "CLOSED") return { error: "Solo se puede facturar un viaje cerrado." };
    const rate = await tx.rateCard.findFirst({
      where: { tenantId: tenant.id, customerAccountId: trip.customerAccountId, serviceTypeId: trip.serviceTypeId, active: true },
      select: { amountMinor: true, currency: true },
    });
    const lines = await tx.tripFinancialEntry.findMany({
      where: { tenantId: tenant.id, tripId: trip.id, ...BILLABLE_INCOME_WHERE },
      select: CHARGE_LINE_SELECT,
    });
    const charge = tripCharge(lines.map(toChargeLine), rate?.amountMinor ?? null);
    if (charge.totalMinor === null) return { error: "Defina primero la tarifa de este cliente y servicio." };
    if (charge.totalMinor <= 0 || charge.totalMinor > MAX_RATE_MINOR) {
      return { error: `El total a cobrar (${formatMinor(charge.totalMinor)} ${BILLING_CURRENCY}) debe ser mayor que cero y no pasar de ${formatMinor(MAX_RATE_MINOR)}. Revise las líneas del viaje.` };
    }
    const currency = rate?.currency ?? BILLING_CURRENCY;
    const line = charge.fromRate
      ? await tx.tripFinancialEntry.create({
          data: {
            tenantId: tenant.id, tripId: trip.id, kind: "INGRESO", category: BASE_CATEGORY, amount: minorToPlain(charge.baseMinor!),
            currency, billable: true, fromRateCard: true, createdById: user.id,
          },
        })
      : null;
    const mark = await tx.tripBillingMark.create({
      data: {
        tenantId: tenant.id, tripId: trip.id, amountMinor: charge.totalMinor, currency,
        invoiceRef: parsed.data.invoiceRef || null, markedById: user.id,
      },
    });
    await audit({
      tenantId: tenant.id, actorId: user.id, actorRole: membership.role,
      action: "trip.billing_mark", entity: "Trip", entityId: trip.id,
      after: {
        reference: trip.reference, amountMinor: mark.amountMinor, baseMinor: charge.baseMinor, extrasMinor: charge.extrasMinor,
        currency: mark.currency, invoiceRef: mark.invoiceRef, createdEntryId: line?.id ?? null,
      },
    }, tx);
    return { notice: "facturado" };
  });
  if ("error" in outcome) return actionError(outcome.error!);
  // La fila desaparece de la lista: el aviso va en la URL (patrón de acciones de fila; solo códigos cerrados).
  revalidatePath(`/t/${tenantSlug}/finance/billing`);
  redirect(`/t/${tenantSlug}/finance/billing?aviso=${outcome.notice}`);
}

const annulSchema = z.object({
  reason: z
    .string({ error: "Escriba el motivo de la anulación." })
    .trim()
    .min(3, "Escriba el motivo de la anulación (mínimo 3 caracteres).")
    .max(300, "El motivo admite hasta 300 caracteres."),
});

/**
 * Deshace una marca de «facturado» (FIN-09): el viaje vuelve a «Listos para facturar» y puede marcarse de nuevo.
 * La marca se quita y la línea «Tarifa base» que ella creó se anula (ADR-081); quién, cuándo, por qué y lo que
 * tenía quedan en la auditoría.
 */
export async function annulBillingMarkAction(tenantSlug: string, tripId: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await authorize(tenantSlug);
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const parsed = parseForm(annulSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  if (!z.string().uuid().safeParse(tripId).success) return actionError("Ese viaje no está marcado como facturado.");
  const db = getDb();
  const mark = await db.tripBillingMark.findFirst({
    where: { tripId, tenantId: tenant.id },
    select: { id: true, amountMinor: true, currency: true, invoiceRef: true, markedById: true, markedAt: true, trip: { select: { reference: true } } },
  });
  if (!mark) return actionError("Ese viaje no está marcado como facturado.");
  const removed = await db.$transaction(async (tx) => {
    // Mismo bloqueo que al marcar y al registrar líneas: la marca y sus líneas cambian de una en una.
    await tx.$queryRaw`SELECT id FROM trips WHERE id = ${tripId}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const result = await tx.tripBillingMark.deleteMany({ where: { id: mark.id, tenantId: tenant.id } });
    if (result.count === 0) return false;
    const voided = await tx.tripFinancialEntry.updateMany({
      where: { tenantId: tenant.id, tripId, fromRateCard: true, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: user.id, voidReason: `Marca de facturado anulada: ${parsed.data.reason}`.slice(0, 300) },
    });
    await audit({
      tenantId: tenant.id, actorId: user.id, actorRole: membership.role,
      action: "trip.billing_mark.annul", entity: "Trip", entityId: tripId,
      before: { reference: mark.trip.reference, amountMinor: mark.amountMinor, currency: mark.currency, invoiceRef: mark.invoiceRef, markedById: mark.markedById, markedAt: mark.markedAt.toISOString() },
      after: { reason: parsed.data.reason, voidedEntries: voided.count },
    }, tx);
    return true;
  });
  if (!removed) return actionError("Esa marca ya estaba anulada.");
  revalidatePath(`/t/${tenantSlug}/finance/billing`);
  redirect(`/t/${tenantSlug}/finance/billing?aviso=marca-anulada`);
}
