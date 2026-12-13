"use server";

import { choice, optionalText } from "@/lib/server/form-schemas";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AMOUNT_MESSAGE, parseAmount } from "@/lib/finance/amount";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission, requireTenantRole } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/server/tenant-permissions";

const KINDS = ["INGRESO", "COSTO"] as const;
const CATEGORIES = [
  "TARIFA_BASE", "RECARGO", "ESPERA_FACTURABLE", "DEMURRAGE_FACTURABLE", "DETENTION_FACTURABLE",
  "REEMBOLSABLE", "SERVICIO_ADICIONAL", "AJUSTE", "IMPUESTO", "COMBUSTIBLE", "PEAJE", "VIATICOS",
  "CONDUCTOR", "SUBCONTRATISTA", "MANTENIMIENTO", "GASTOS_PORTUARIOS", "ALMACENAJE", "RETENCION",
  "ESPERA_COSTO", "DEMURRAGE_COSTO", "DETENTION_COSTO", "REENTREGA", "CARGOS_TERMINAL",
  "REPARACION", "SEGURO", "ADMINISTRATIVO", "OTRO",
] as const;

const MANAGE_ROLES = ["TENANT_OWNER", "TENANT_ADMIN"] as const;

const schema = z.object({
  tripId: z.string({ error: "Seleccione el viaje." }).uuid("Seleccione el viaje."),
  kind: choice(KINDS, "el tipo"),
  category: choice(CATEGORIES, "la categoría"),
  amount: z.string({ error: AMOUNT_MESSAGE }).refine((value) => parseAmount(value) !== null, AMOUNT_MESSAGE),
  currency: z.string().trim().max(3, "La moneda usa 3 letras.").default("USD"),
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

  const trip = await getDb().trip.findFirst({
    where: { id: parsed.tripId, tenantId: tenant.id },
    select: { id: true },
  });
  if (!trip) return actionError("El viaje no existe en su empresa.");

  const created = await getDb().tripFinancialEntry.create({
    data: {
      tenantId: tenant.id,
      tripId: parsed.tripId,
      kind: parsed.kind,
      category: parsed.category,
      amount: parseAmount(parsed.amount)!,
      currency: parsed.currency,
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
    after: { kind: parsed.kind, category: parsed.category, amount: Number(parsed.amount) },
  });

  revalidatePath(`/t/${tenantSlug}/finance`);
  return actionOk("Línea registrada.");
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
  const parsed = parseForm(voidSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  if (!z.string().uuid().safeParse(entryId).success) return actionError("La línea no existe en su empresa.");

  const db = getDb();
  const entry = await db.tripFinancialEntry.findFirst({
    where: { id: entryId, tenantId: tenant.id },
    select: { tripId: true, kind: true, category: true, amount: true },
  });
  if (!entry) return actionError("La línea no existe en su empresa.");
  // Condicional a que siga vigente: dos pestañas dejan una sola anulación (con su primer motivo).
  const result = await db.tripFinancialEntry.updateMany({
    where: { id: entryId, tenantId: tenant.id, voidedAt: null },
    data: { voidedAt: new Date(), voidedById: user.id, voidReason: parsed.data.reason },
  });
  if (result.count === 0) return actionError("Esa línea ya estaba anulada.");

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "finance.entry.void",
    entity: "TripFinancialEntry",
    entityId: entryId,
    before: { tripId: entry.tripId, kind: entry.kind, category: entry.category, amount: Number(entry.amount) },
    after: { reason: parsed.data.reason },
  });

  revalidatePath(`/t/${tenantSlug}/finance`);
  // El formulario de la fila desaparece: el aviso va en la URL.
  redirect(`/t/${tenantSlug}/finance/lines?viaje=${entry.tripId}&aviso=anulada`);
}
