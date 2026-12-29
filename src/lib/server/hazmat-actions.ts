"use server";

import { toRecordId } from "@/lib/ids";
import { parseForm } from "@/lib/catalog/form";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { optionalText, requiredText } from "@/lib/server/form-schemas";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { BEFORE_DEPARTURE_STATUSES } from "@/lib/hazmat/departure";
import { computeHazmatReadiness } from "@/lib/server/hazmat-data";
import { resolveCustomerTripLink } from "@/lib/server/customer-trip-link";
import { hazmatTripCrewProblem } from "@/lib/server/hazmat-trip-crew";
import {
  HAZMAT_DISPATCH_STATUS,
  canApproveHazmat,
  canTransitionHazmat,
  hazmatEditable,
  hazmatNeedsApproval,
  hazmatRecords,
} from "@/lib/hazmat/lifecycle";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { hazmatAllowsDispatch } from "@/lib/hazmat/readiness";
import type { HazmatStatus, TenantRole } from "@/generated/prisma";

const HAZARD_CLASSES = [
  "CLASE_1_EXPLOSIVOS", "CLASE_2_GASES", "CLASE_3_LIQUIDOS_INFLAMABLES",
  "CLASE_4_SOLIDOS_INFLAMABLES", "CLASE_5_COMBURENTES", "CLASE_6_TOXICOS",
  "CLASE_7_RADIACTIVOS", "CLASE_8_CORROSIVOS", "CLASE_9_VARIOS", "NO_APLICA",
] as const;


const createSchema = z.object({
  reference: requiredText("la referencia", 2, 80),
  productName: requiredText("el producto", 2, 120),
  productType: optionalText("el tipo de producto", 80),
  unNumber: optionalText("el número UN", 16),
  hazardClass: z.enum(HAZARD_CLASSES, { error: "Seleccione la clase de peligro." }).default("NO_APLICA"),
  safetyDataSheetRef: optionalText("la hoja de seguridad", 200),
  cargoOwner: optionalText("el dueño de la carga", 120),
  loadPoint: optionalText("el punto de carga", 120),
  deliveryPoint: optionalText("el punto de entrega", 120),
  quantity: z.string().optional(),
  unit: optionalText("la unidad", 20),
  driverCode: optionalText("el código de conductor", 40),
  vehicleCode: optionalText("el código de vehículo", 40),
  tankCode: optionalText("el código de tanque", 40),
  authorizedRoute: optionalText("la ruta autorizada", 200),
  authorizedSchedule: optionalText("el horario autorizado", 120),
  contingencyPlanRef: optionalText("el plan de contingencia", 200),
  notes: optionalText("las observaciones", 1000),
  lot: optionalText("el lote", 80),
  emergencyContacts: optionalText("los contactos de emergencia", 500),
  customerAccountId: z.string().uuid("Seleccione un cliente de la lista.").optional(),
  tripReference: optionalText("la referencia del viaje", 40),
});

/**
 * Quitar el enlace o cerrar una orden deja de frenar la salida de su viaje: con el viaje asignado y sin salir, solo
 * quien puede aprobar despachos (ADR-087).
 */
async function releaseProblem(tenantId: string, tripId: string | null, role: TenantRole): Promise<string | null> {
  if (!tripId || hasPermission(role, "tenant.hazmat.approve")) return null;
  const trip = await getDb().trip.findFirst({
    where: {
      id: tripId,
      tenantId,
      status: { in: [...BEFORE_DEPARTURE_STATUSES] },
      OR: [{ driverId: { not: null } }, { vehicleId: { not: null } }],
    },
    select: { reference: true },
  });
  return trip
    ? `El viaje ${trip.reference} ya está asignado y no ha salido: quitarle esta orden o cancelarla le corresponde a quien aprueba despachos de carga peligrosa.`
    : null;
}

function num(v?: string): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function createHazmatShipmentAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.manage");
  await requireModuleEnabled(tenant.id, "hazmat");
  if (!hasPermission(membership.role, "tenant.hazmat.manage")) {
    return actionError("Su rol no puede registrar envíos.");
  }

  const form = parseForm(createSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;
  const links = await resolveCustomerTripLink(tenant.id, parsed.customerAccountId, parsed.tripReference);
  if (!links.ok) return actionError(links.error, { fieldErrors: { [links.field]: links.error } });
  // Enlazar después de asignar no puede saltarse la comprobación de recursos (ADR-087).
  const crewProblem = links.data.tripId ? await hazmatTripCrewProblem(tenant.id, links.data.tripId, parsed) : null;
  if (crewProblem) return actionError(crewProblem, { fieldErrors: { tripReference: crewProblem } });

  try {
    await getDb().$transaction(async (tx) => {
      const shipment = await tx.hazmatShipment.create({
        data: {
          tenantId: tenant.id,
          reference: parsed.reference,
          productName: parsed.productName,
          productType: parsed.productType ?? null,
          unNumber: parsed.unNumber ?? null,
          hazardClass: parsed.hazardClass,
          safetyDataSheetRef: parsed.safetyDataSheetRef ?? null,
          cargoOwner: parsed.cargoOwner ?? null,
          loadPoint: parsed.loadPoint ?? null,
          deliveryPoint: parsed.deliveryPoint ?? null,
          quantity: num(parsed.quantity),
          unit: parsed.unit ?? null,
          driverCode: parsed.driverCode ?? null,
          vehicleCode: parsed.vehicleCode ?? null,
          tankCode: parsed.tankCode ?? null,
          authorizedRoute: parsed.authorizedRoute ?? null,
          authorizedSchedule: parsed.authorizedSchedule ?? null,
          contingencyPlanRef: parsed.contingencyPlanRef ?? null,
          notes: parsed.notes ?? null,
          lot: parsed.lot ?? null,
          emergencyContacts: parsed.emergencyContacts ?? null,
          ...links.data,
          status: "ORDEN_RECIBIDA",
          complianceState: "NO_VERIFICADO",
        },
      });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "hazmat.create",
        entity: "HazmatShipment",
        entityId: shipment.id,
        after: { reference: parsed.reference, hazardClass: parsed.hazardClass, unNumber: parsed.unNumber },
      }, tx);
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const message = "Ya existe un envío con esa referencia.";
    return actionError(message, { fieldErrors: { reference: message } });
  }

  revalidatePath(`/t/${tenantSlug}/hazmat`);
  return actionOk("Envío registrado.");
}

// ---------------------------------------------------------------------------
// Recalcular aptitud de cumplimiento desde los documentos verificados.
// ---------------------------------------------------------------------------
const idSchema = z.object({ shipmentId: z.string().uuid() });

export async function refreshHazmatComplianceAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.manage");
  await requireModuleEnabled(tenant.id, "hazmat");
  if (!hasPermission(membership.role, "tenant.hazmat.manage")) {
    redirect(`/t/${tenantSlug}/hazmat`);
  }
  const { shipmentId } = idSchema.parse({ shipmentId: toRecordId(formData.get("shipmentId")) });

  const shipment = await getDb().hazmatShipment.findFirst({ where: { id: shipmentId, tenantId: tenant.id } });
  if (!shipment) return actionError("El embarque no existe en su empresa.");

  const readiness = await computeHazmatReadiness(tenant.id, shipment);
  await getDb().$transaction(async (tx) => {
    await tx.hazmatShipment.update({
      where: { id: shipmentId },
      data: { complianceState: readiness.state },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "hazmat.compliance.refresh",
      entity: "HazmatShipment",
      entityId: shipmentId,
      after: { complianceState: readiness.state, blocking: readiness.blockingIssues.length },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/hazmat/${shipmentId}`);
  redirect(`/t/${tenantSlug}/hazmat/${shipmentId}`);
}

// ---------------------------------------------------------------------------
// Aprobar el despacho. Requiere rol hazmat.approve, haber terminado las validaciones y aptitud que lo permita.
// La IA NUNCA aprueba: esto es una decisión humana registrada y auditada.
// ---------------------------------------------------------------------------
export async function approveHazmatDispatchAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.approve");
  await requireModuleEnabled(tenant.id, "hazmat");
  if (!hasPermission(membership.role, "tenant.hazmat.approve")) return actionError("Su rol no puede aprobar despachos.");
  const input = idSchema.safeParse({ shipmentId: formData.get("shipmentId") });
  if (!input.success) return actionError("Solicitud no válida.");

  const db = getDb();
  const shipment = await db.hazmatShipment.findFirst({ where: { id: input.data.shipmentId, tenantId: tenant.id } });
  if (!shipment) return actionError("La orden no existe.");
  if (!canApproveHazmat(shipment.status, shipment.approvedAt)) {
    return actionError("La orden no está en un estado que admita aprobación: termine antes las validaciones.");
  }
  const crewProblem = shipment.tripId ? await hazmatTripCrewProblem(tenant.id, shipment.tripId, shipment) : null;
  if (crewProblem) return actionError(crewProblem);

  const readiness = await computeHazmatReadiness(tenant.id, shipment);

  if (!hazmatAllowsDispatch(readiness.state)) {
    // No cumple: se registra el estado pero NO se aprueba.
    await db.$transaction(async (tx) => {
      await tx.hazmatShipment.update({ where: { id: shipment.id }, data: { complianceState: readiness.state } });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "hazmat.approve.blocked",
        entity: "HazmatShipment",
        entityId: shipment.id,
        after: { complianceState: readiness.state, blocking: readiness.blockingIssues.map((i) => i.key) },
      }, tx);
    });
    revalidatePath(`/t/${tenantSlug}/hazmat/${shipment.id}`);
    return actionError("No cumple los requisitos bloqueantes. Resuelva la documentación antes de aprobar.");
  }

  const approved = await db.$transaction(async (tx) => {
    const result = await tx.hazmatShipment.updateMany({
      where: { id: shipment.id, tenantId: tenant.id, status: shipment.status, approvedAt: null },
      data: {
        complianceState: readiness.state,
        approvedById: user.id,
        approvedAt: new Date(),
        ...(shipment.status === "ELEGIBILIDAD_CALCULADA" ? { status: "APROBACION_OPERACIONAL" as const } : {}),
      },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "hazmat.approve",
      entity: "HazmatShipment",
      entityId: shipment.id,
      after: { complianceState: readiness.state, approved: true },
    }, tx);
    return true;
  });
  if (!approved) return actionError("La orden cambió mientras la revisaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/hazmat/${shipment.id}`);
  return actionOk("Despacho aprobado.");
}

// ---------------------------------------------------------------------------
// Avanzar el ciclo de vida (con guarda de aprobación para el despacho).
// ---------------------------------------------------------------------------
const transitionSchema = z.object({
  shipmentId: z.string().uuid(),
  nextStatus: z.string().min(2).max(40),
});

export async function transitionHazmatAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.manage");
  await requireModuleEnabled(tenant.id, "hazmat");
  if (!hasPermission(membership.role, "tenant.hazmat.manage")) return actionError("Su rol no puede avanzar la orden.");
  const input = transitionSchema.safeParse({
    shipmentId: formData.get("shipmentId"),
    nextStatus: formData.get("nextStatus"),
  });
  if (!input.success) return actionError("Solicitud no válida.");
  const nextStatus = input.data.nextStatus as HazmatStatus;

  const db = getDb();
  const shipment = await db.hazmatShipment.findFirst({ where: { id: input.data.shipmentId, tenantId: tenant.id } });
  if (!shipment) return actionError("La orden no existe.");
  if (!canTransitionHazmat(shipment.status, nextStatus)) return actionError("Ese cambio de estado no está permitido.");

  if (nextStatus === "CANCELADA" || nextStatus === "EXPEDIENTE_CERRADO") {
    const release = await releaseProblem(tenant.id, shipment.tripId, membership.role);
    if (release) return actionError(release);
  }
  // Guarda dura: no se avanza sin aprobación registrada.
  if (hazmatNeedsApproval(nextStatus) && !shipment.approvedAt) {
    return actionError("Falta la aprobación del despacho.");
  }
  // Al despachar se vuelve a comprobar: un documento pudo vencer desde la aprobación.
  if (nextStatus === HAZMAT_DISPATCH_STATUS) {
    const crewProblem = shipment.tripId ? await hazmatTripCrewProblem(tenant.id, shipment.tripId, shipment) : null;
    if (crewProblem) return actionError(crewProblem);
    const readiness = await computeHazmatReadiness(tenant.id, shipment);
    if (!hazmatAllowsDispatch(readiness.state)) {
      await db.$transaction(async (tx) => {
        await tx.hazmatShipment.update({ where: { id: shipment.id }, data: { complianceState: readiness.state } });
        await audit({
          tenantId: tenant.id,
          actorId: user.id,
          actorRole: membership.role,
          action: "hazmat.dispatch.blocked",
          entity: "HazmatShipment",
          entityId: shipment.id,
          after: { complianceState: readiness.state, blocking: readiness.blockingIssues.map((i) => i.key) },
        }, tx);
      });
      revalidatePath(`/t/${tenantSlug}/hazmat/${shipment.id}`);
      return actionError(
        `No se puede despachar: ${readiness.blockingIssues.map((issue) => issue.label).join(", ")}.`,
      );
    }
  }

  const moved = await db.$transaction(async (tx) => {
    const result = await tx.hazmatShipment.updateMany({
      where: { id: shipment.id, tenantId: tenant.id, status: shipment.status },
      data: { status: nextStatus },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "hazmat.transition",
      entity: "HazmatShipment",
      entityId: shipment.id,
      before: { status: shipment.status },
      after: { status: nextStatus },
    }, tx);
    return true;
  });
  if (!moved) return actionError("La orden cambió mientras la revisaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/hazmat/${shipment.id}`);
  return actionOk("Estado actualizado.");
}

// ---------------------------------------------------------------------------
// Corregir la orden antes del despacho. Cambiar datos retira la aprobación.
// ---------------------------------------------------------------------------
const correction = (label: string) => optionalText(label, 200);

const updateSchema = z.object({
  shipmentId: z.string().uuid(),
  productName: requiredText("el producto", 2, 120),
  unNumber: optionalText("el número UN", 16),
  hazardClass: z.enum(HAZARD_CLASSES, { error: "Seleccione la clase de peligro." }),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,11}(\.\d{1,3})?$/, "Escriba la cantidad como número, con hasta 3 decimales.")
    .optional(),
  unit: optionalText("la unidad", 20),
  customerAccountId: z.string().uuid("Seleccione un cliente de la lista.").optional(),
  tripReference: optionalText("la referencia del viaje", 40),
  driverCode: correction("el código de conductor"),
  vehicleCode: correction("el código de vehículo"),
  tankCode: correction("el código de tanque"),
  safetyDataSheetRef: correction("la hoja de seguridad"),
  authorizedRoute: correction("la ruta autorizada"),
  authorizedSchedule: correction("el horario autorizado"),
  contingencyPlanRef: correction("el plan de contingencia"),
  loadPoint: correction("el punto de carga"),
  deliveryPoint: correction("el punto de entrega"),
  lot: optionalText("el lote", 80),
  emergencyContacts: optionalText("los contactos de emergencia", 500),
});

export async function updateHazmatShipmentAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.manage");
  await requireModuleEnabled(tenant.id, "hazmat");
  if (!hasPermission(membership.role, "tenant.hazmat.manage")) return actionError("Su rol no puede editar la orden.");
  const form = parseForm(updateSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const shipment = await db.hazmatShipment.findFirst({ where: { id: parsed.shipmentId, tenantId: tenant.id } });
  if (!shipment) return actionError("La orden no existe.");
  if (!hazmatEditable(shipment.status)) return actionError("La orden ya se despachó o está cerrada: no admite cambios.");

  const links = await resolveCustomerTripLink(tenant.id, parsed.customerAccountId, parsed.tripReference);
  if (!links.ok) return actionError(links.error, { fieldErrors: { [links.field]: links.error } });

  const data = {
    productName: parsed.productName,
    unNumber: parsed.unNumber ?? null,
    hazardClass: parsed.hazardClass,
    quantity: parsed.quantity ?? null,
    unit: parsed.unit ?? null,
    driverCode: parsed.driverCode ?? null,
    vehicleCode: parsed.vehicleCode ?? null,
    tankCode: parsed.tankCode ?? null,
    safetyDataSheetRef: parsed.safetyDataSheetRef ?? null,
    authorizedRoute: parsed.authorizedRoute ?? null,
    authorizedSchedule: parsed.authorizedSchedule ?? null,
    contingencyPlanRef: parsed.contingencyPlanRef ?? null,
    loadPoint: parsed.loadPoint ?? null,
    deliveryPoint: parsed.deliveryPoint ?? null,
    lot: parsed.lot ?? null,
    emergencyContacts: parsed.emergencyContacts ?? null,
    ...links.data,
  };
  const before = { ...shipment, quantity: shipment.quantity === null ? null : String(shipment.quantity) };
  // La cantidad se compara como número: «10» y «10.000» son la misma.
  const same = (key: keyof typeof data) =>
    key === "quantity" && before.quantity !== null && data.quantity !== null
      ? Number(before.quantity) === Number(data.quantity)
      : before[key] === data[key];
  const changed = (Object.keys(data) as (keyof typeof data)[]).filter((key) => !same(key));
  if (changed.length === 0) return actionOk("No había cambios.");
  const release = changed.includes("tripId") ? await releaseProblem(tenant.id, shipment.tripId, membership.role) : null;
  if (release) return actionError(release, { fieldErrors: { tripReference: release } });

  const crewChanged = changed.some((key) => key === "tripId" || key === "driverCode" || key === "vehicleCode" || key === "tankCode");
  const crewProblem = crewChanged && data.tripId ? await hazmatTripCrewProblem(tenant.id, data.tripId, data) : null;
  if (crewProblem) return actionError(crewProblem);

  const readiness = await computeHazmatReadiness(tenant.id, { ...shipment, ...data, quantity: shipment.quantity });
  const withdraw = Boolean(shipment.approvedAt);
  const revertStatus = withdraw || hazmatNeedsApproval(shipment.status) || shipment.status === "APROBACION_OPERACIONAL";
  const saved = await db.$transaction(async (tx) => {
    const result = await tx.hazmatShipment.updateMany({
      where: { id: shipment.id, tenantId: tenant.id, status: shipment.status },
      data: {
        ...data,
        complianceState: readiness.state,
        ...(withdraw ? { approvedAt: null, approvedById: null } : {}),
        ...(revertStatus ? { status: "ELEGIBILIDAD_CALCULADA" as const } : {}),
      },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "hazmat.update",
      entity: "HazmatShipment",
      entityId: shipment.id,
      before: Object.fromEntries(changed.map((key) => [key, before[key]])),
      after: { ...Object.fromEntries(changed.map((key) => [key, data[key]])), approvalWithdrawn: withdraw },
    }, tx);
    return true;
  });
  if (!saved) return actionError("La orden cambió mientras la revisaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/hazmat/${shipment.id}`);
  return actionOk(withdraw ? "Orden actualizada. La aprobación se retiró: debe aprobarse de nuevo." : "Orden actualizada.");
}

// ---------------------------------------------------------------------------
// Cantidades reales y lote, ya en ruta. No cambian lo aprobado: la aprobación se conserva.
// ---------------------------------------------------------------------------
const measured = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,3})?$/, "Escriba la cantidad como número, con hasta 3 decimales.")
  .optional();

const quantitiesSchema = z.object({
  shipmentId: z.string().uuid(),
  dispatchedQty: measured,
  receivedQty: measured,
  lot: optionalText("el lote", 80),
});

export async function recordHazmatQuantitiesAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.manage");
  await requireModuleEnabled(tenant.id, "hazmat");
  formData.set("shipmentId", toRecordId(formData.get("shipmentId")));
  const form = parseForm(quantitiesSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const shipment = await db.hazmatShipment.findFirst({ where: { id: parsed.shipmentId, tenantId: tenant.id } });
  if (!shipment) return actionError("La orden no existe.");
  const allowed = hazmatRecords(shipment.status);
  if (!allowed.dispatched) return actionError("Las cantidades se anotan desde que sale la unidad y hasta cerrar el expediente.");
  if (!allowed.received && parsed.receivedQty) {
    return actionError("La cantidad recibida se anota cuando la unidad llega al destino.", {
      fieldErrors: { receivedQty: "Todavía no ha llegado al destino." },
    });
  }

  const data = {
    dispatchedQty: parsed.dispatchedQty ?? null,
    ...(allowed.received ? { receivedQty: parsed.receivedQty ?? null } : {}),
    lot: parsed.lot ?? null,
  };
  const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
  const saved = await db.$transaction(async (tx) => {
    const result = await tx.hazmatShipment.updateMany({
      where: { id: shipment.id, tenantId: tenant.id, status: shipment.status },
      data,
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "hazmat.quantities",
      entity: "HazmatShipment",
      entityId: shipment.id,
      before: { dispatchedQty: text(shipment.dispatchedQty), receivedQty: text(shipment.receivedQty), lot: shipment.lot },
      after: data,
    }, tx);
    return true;
  });
  if (!saved) return actionError("La orden cambió mientras la revisaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/hazmat/${shipment.id}`);
  return actionOk("Cantidades guardadas.");
}
