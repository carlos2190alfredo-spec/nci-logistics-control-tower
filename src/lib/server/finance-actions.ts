"use server";

import { escapeLikePattern } from "@/lib/server/like";
import { choice, optionalText } from "@/lib/server/form-schemas";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma";
import { AMOUNT_MESSAGE, parseAmount } from "@/lib/finance/amount";
import { BILLING_CURRENCY, isBillableIncome } from "@/lib/finance/billing";
import { REVENUE_CATEGORIES } from "@/lib/ui/finance";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission, requireTenantRole } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { hasPermission } from "@/lib/server/tenant-permissions";

const CATEGORIES = [
  "TARIFA_BASE", "RECARGO", "ESPERA_FACTURABLE", "DEMURRAGE_FACTURABLE", "DETENTION_FACTURABLE",
  "REEMBOLSABLE", "SERVICIO_ADICIONAL", "AJUSTE", "IMPUESTO", "COMBUSTIBLE", "PEAJE", "VIATICOS",
  "CONDUCTOR", "SUBCONTRATISTA", "MANTENIMIENTO", "GASTOS_PORTUARIOS", "ALMACENAJE", "RETENCION",
  "ESPERA_COSTO", "DEMURRAGE_COSTO", "DETENTION_COSTO", "REENTREGA", "CARGOS_TERMINAL",
  "REPARACION", "SEGURO", "ADMINISTRATIVO", "OTRO",
] as const;

const MANAGE_ROLES = ["TENANT_OWNER", "TENANT_ADMIN"] as const;


const schema = z.object({
  tripId: z.string().uuid("Seleccione el viaje.").optional(),
  // FIN-11: la lista ofrece los 100 viajes más recientes; uno anterior se indica por su referencia.
  tripReference: optionalText("la referencia del viaje", 40),
  category: choice(CATEGORIES, "la categoría"),
  amount: z.string({ error: AMOUNT_MESSAGE }).refine((value) => parseAmount(value) !== null, AMOUNT_MESSAGE),
  // FIN-06: se suman como dólares, así que no se acepta otra moneda.
  currency: z.string().trim().refine((value) => value.toUpperCase() === BILLING_CURRENCY, `Los montos se registran en ${BILLING_CURRENCY}.`).optional(),
  billable: z.boolean().default(true),
  notes: optionalText("las notas", 500),
});

export async function addFinancialEntryAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "finance");
  if (!hasPermission(membership.role, "tenant.finance.manage")) {
    return actionError("Su rol no puede registrar líneas financieras.");
  }

  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  if (!parsed.tripReference && !parsed.tripId) return actionError("Seleccione el viaje.");
  const trip = await getDb().trip.findFirst({
    where: parsed.tripReference
      ? { tenantId: tenant.id, reference: { equals: escapeLikePattern(parsed.tripReference), mode: "insensitive" } }
      : { id: parsed.tripId, tenantId: tenant.id },
    select: { id: true },
  });
  if (!trip) return actionError("El viaje no existe en su empresa.");
  // FIN-07: el tipo sale de la categoría; un costo no puede quedar registrado como ingreso.
  const kind = REVENUE_CATEGORIES.includes(parsed.category) ? "INGRESO" : "COSTO";

  const billableIncome = isBillableIncome({ kind, category: parsed.category, billable: parsed.billable });
  const saved = await getDb().$transaction(async (tx) => {
    // Un viaje facturado ya tiene su monto congelado: lo que lo cambiaría exige anular antes la marca (ADR-081).
    if (billableIncome && (await lockBilledTrip(tx, tenant.id, trip.id))) return false;
    const created = await tx.tripFinancialEntry.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        kind,
        category: parsed.category,
        amount: parseAmount(parsed.amount)!,
        currency: BILLING_CURRENCY,
        billable: parsed.billable,
        notes: parsed.notes ?? null,
        createdById: user.id,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "finance.entry.create",
      entity: "TripFinancialEntry",
      entityId: created.id,
      after: { kind, category: parsed.category, amount: Number(parsed.amount) },
    }, tx);
    return true;
  });
  if (!saved) return actionError(BILLED_TRIP_MESSAGE);

  revalidatePath(`/t/${tenantSlug}/finance`);
  return actionOk("Línea registrada.");
}

const BILLED_TRIP_MESSAGE =
  "Este viaje está marcado como facturado y su monto quedó congelado. Para cambiar lo que se cobra, anule primero la marca en «Tarifas y facturación» y vuelva a marcarlo.";

/** Bloquea la fila del viaje hasta el final de la transacción y dice si ya está marcado como facturado. */
async function lockBilledTrip(tx: Prisma.TransactionClient, tenantId: string, tripId: string): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM trips WHERE id = ${tripId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  return (await tx.tripBillingMark.count({ where: { tenantId, tripId } })) > 0;
}

const voidSchema = z.object({
  reason: z
    .string({ error: "Escriba el motivo de la anulación." })
    .trim()
    .min(3, "Escriba el motivo de la anulación (mínimo 3 caracteres).")
    .max(300, "El motivo admite hasta 300 caracteres."),
});

/**
 * Anula una línea financiera (ADR-063): no se borra ni se edita. Deja de sumar en pantalla, PDF y CSV y queda
 * registrada con quién, cuándo y por qué. Para corregir un error se anula y se registra la línea correcta.
 */
export async function voidFinancialEntryAction(
  tenantSlug: string,
  entryId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.finance.manage");
  await requireModuleEnabled(tenant.id, "finance");
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const parsed = parseForm(voidSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  if (!z.string().uuid().safeParse(entryId).success) return actionError("La línea no existe en su empresa.");

  const db = getDb();
  const entry = await db.tripFinancialEntry.findFirst({
    where: { id: entryId, tenantId: tenant.id },
    select: { tripId: true, kind: true, category: true, amount: true, billable: true },
  });
  if (!entry) return actionError("La línea no existe en su empresa.");
  // Condicional a que siga vigente: dos pestañas dejan una sola anulación (con su primer motivo).
  const voided = await db.$transaction(async (tx) => {
    if (isBillableIncome({ ...entry, voidedAt: null }) && (await lockBilledTrip(tx, tenant.id, entry.tripId))) return "billed";
    const result = await tx.tripFinancialEntry.updateMany({
      where: { id: entryId, tenantId: tenant.id, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: user.id, voidReason: parsed.data.reason },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "finance.entry.void",
      entity: "TripFinancialEntry",
      entityId: entryId,
      before: { tripId: entry.tripId, kind: entry.kind, category: entry.category, amount: Number(entry.amount) },
      after: { reason: parsed.data.reason },
    }, tx);
    return true;
  });
  if (voided === "billed") return actionError(BILLED_TRIP_MESSAGE);
  if (!voided) return actionError("Esa línea ya estaba anulada.");

  revalidatePath(`/t/${tenantSlug}/finance`);
  // El formulario de la fila desaparece: el aviso va en la URL.
  redirect(`/t/${tenantSlug}/finance/lines?viaje=${entry.tripId}&aviso=anulada`);
}
