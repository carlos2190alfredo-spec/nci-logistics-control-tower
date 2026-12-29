import { z } from "zod";
import type { Prisma, TenantRole } from "@/generated/prisma";
import { ErrorCodes } from "@/lib/server/errors";
import { assertWithinPlanLimit, PlanLimitError } from "@/lib/server/plan-limits";
import {
  INCIDENT_PRIORITIES,
  isCustomerMessagePending,
  publishesCustomerMessage,
  toIncidentCategory,
  toIncidentPriority,
} from "@/lib/domain/incident-followup";
import { notifyCustomerMessageToReview } from "@/lib/server/incident-message-notice";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { getRolesForPermission } from "@/lib/domain/tenant-permissions";

export type SyncCtx = {
  userId: string;
  userName: string;
  tenantId: string;
  tenantSlug: string;
  role: TenantRole;
};

export type SyncHandlerResult =
  | {
      ok: true;
      entityId: string;
      audit: { action: string; entity: string; after: Record<string, unknown> };
      /** Avisos: corren solo si la transacción confirmó. */
      afterCommit?: () => Promise<void>;
    }
  | { ok: false; errorCode: string; retryable: boolean };

/**
 * El handler escribe SIEMPRE con `tx` (ADR-066, DB-12): el efecto y el recibo se confirman juntos o ninguno. La
 * auditoría la escribe el procesador después de confirmar.
 */
export type SyncHandler = (ctx: SyncCtx, formData: FormData, tx: Prisma.TransactionClient) => Promise<SyncHandlerResult>;

export type SyncRegistryEntry = {
  handler: SyncHandler;
  allowedRoles: readonly TenantRole[];
};

// ---------------------------------------------------------------------------
// incident.report — roles de operación sobre cualquier viaje del tenant; el
//                   conductor solo sobre un viaje suyo sin cerrar (AUTZ-01).
// ---------------------------------------------------------------------------
const reportIncidentSchema = z.object({
  tripId: z.string().uuid(),
  category: z.string().min(1).max(64),
  priority: z.enum(INCIDENT_PRIORITIES),
  internalDescription: z.string().min(1).max(500),
  customerMessage: z.string().max(500).optional(),
});

const reportIncidentHandler: SyncHandler = async (ctx, formData, tx) => {
  const parsed = reportIncidentSchema.parse({
    tripId: formData.get("tripId"),
    category: toIncidentCategory(formData.get("category")),
    priority: toIncidentPriority(formData.get("priority")),
    internalDescription:
      formData.get("internalDescription")?.toString().trim() ||
      formData.get("customerMessage") ||
      "Incidencia registrada.",
    customerMessage: formData.get("customerMessage")?.toString().trim() || undefined,
  });

  const trip = await tx.trip.findFirst({
    where: {
      id: parsed.tripId,
      tenantId: ctx.tenantId,
      ...(ctx.role === "DRIVER" ? { driver: { userId: ctx.userId }, status: { notIn: [...TERMINAL_TRIP_STATUSES] } } : {}),
    },
    select: { id: true, customerAccountId: true, reference: true },
  });
  if (!trip) return { ok: false, errorCode: ErrorCodes.RESOURCE_NOT_FOUND, retryable: false };

  const incident = await tx.incident.create({
    data: {
      tenantId: ctx.tenantId,
      customerAccountId: trip.customerAccountId,
      tripId: trip.id,
      category: parsed.category,
      priority: parsed.priority,
      internalDescription: parsed.internalDescription,
      customerMessage: parsed.customerMessage ?? null,
      // ADR-077: el mensaje del conductor no sale hasta que operaciones lo revise.
      visibleToCustomer: publishesCustomerMessage(ctx.role, parsed.customerMessage),
    },
  });

  return {
    ok: true,
    entityId: incident.id,
    audit: { action: "incident.create.sync", entity: "Incident", after: parsed },
    afterCommit: isCustomerMessagePending(incident)
      ? () => notifyCustomerMessageToReview({ tenantId: ctx.tenantId, customerAccountId: trip.customerAccountId, tripReference: trip.reference })
      : undefined,
  };
};

// ---------------------------------------------------------------------------
// driver.create — crear conductor (OWNER, ADMIN, OPERATIONS_MANAGER)
// ---------------------------------------------------------------------------
const createDriverSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(20),
  license: z.string().min(2).max(50),
  phone: z.string().max(30).optional(),
});

const createDriverHandler: SyncHandler = async (ctx, formData, tx) => {
  const parsed = createDriverSchema.parse({
    name: formData.get("name"),
    code: formData.get("code"),
    license: formData.get("license"),
    phone: formData.get("phone")?.toString()?.trim() || undefined,
  });

  // AUTZ-06: la cola sin conexión no es una puerta trasera al límite de conductores del plan.
  try {
    await assertWithinPlanLimit(tx, { tenantId: ctx.tenantId, resource: "drivers", adding: 1 });
  } catch (error) {
    if (error instanceof PlanLimitError) return { ok: false, errorCode: ErrorCodes.PLAN_LIMIT, retryable: false };
    throw error;
  }

  const driver = await tx.driver.create({
    data: {
      tenantId: ctx.tenantId,
      name: parsed.name,
      code: parsed.code,
      license: parsed.license,
      phone: parsed.phone || null,
      status: "AVAILABLE",
    },
  });

  return { ok: true, entityId: driver.id, audit: { action: "driver.create.sync", entity: "Driver", after: parsed } };
};

// ---------------------------------------------------------------------------
// Registry
//
// Se usa un objeto con prototipo nulo para que claves como "__proto__" o
// "constructor" NO existan de forma implícita. Sin esto, un actionId
// malicioso pasaría el chequeo de existencia por herencia de prototipo.
// ---------------------------------------------------------------------------
export const SYNC_ACTION_REGISTRY: Record<string, SyncRegistryEntry> = Object.assign(
  Object.create(null),
  {
    "incident.report": {
      handler: reportIncidentHandler,
      allowedRoles: getRolesForPermission("tenant.incidents.report"),
    },
    "driver.create": {
      handler: createDriverHandler,
      allowedRoles: getRolesForPermission("tenant.drivers.manage"),
    },
  },
);

export function isKnownSyncAction(actionId: string): boolean {
  return Object.hasOwn(SYNC_ACTION_REGISTRY, actionId);
}

/** Lookup seguro: solo devuelve entradas propias, nunca del prototipo. */
export function getSyncActionEntry(actionId: string): SyncRegistryEntry | undefined {
  return Object.hasOwn(SYNC_ACTION_REGISTRY, actionId)
    ? SYNC_ACTION_REGISTRY[actionId]
    : undefined;
}
