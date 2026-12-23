"use server";

import { toRecordId } from "@/lib/ids";
import { parseForm } from "@/lib/catalog/form";
import { choice, optionalText, requiredText } from "@/lib/server/form-schemas";
import { safeNextPath } from "@/lib/server/next-path";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { TenantRole, Trip, TripStatus } from "@/generated/prisma";
import {
  ASSIGNABLE_TRIP_STATUSES,
  EVIDENCE_SUBMITTABLE_STATUSES,
  EVIDENCE_SUBMITTER_ROLES,
  MIN_REASON_LENGTH,
  TERMINAL_TRIP_STATUSES,
  canCloseTrip,
  canTransition,
  customerVisibleStatus,
  requiresDedicatedFlow,
  transitionRequiresReason,
} from "@/lib/domain/state-machine";
import {
  EVIDENCE_DOCUMENT_VISIBILITY,
  POD_MIME_TYPE,
  POD_OBJECT_KEY_SEGMENT,
  evidenceDocumentIdsToPublish,
} from "@/lib/domain/proof-evidence";
import { INCIDENT_REPORT_ROLES } from "@/lib/domain/incident-followup";
import { parseTenantLocal } from "@/lib/datetime";
import { tripStatusLabel } from "@/lib/ui/status";
import { actionError, actionOk, StaleStateError, type ActionResult } from "@/lib/server/action-result";
import { blockingDocumentsNow, unverifiedDocumentsNow } from "@/lib/compliance/eligibility";
import { hasActiveException } from "@/lib/compliance/exceptions";
import { ASSIGNMENT_CONFLICT_WINDOW_MS } from "@/lib/domain/resource-conflict";
import { findResourceConflict } from "@/lib/server/resource-conflicts";
import { signatureHasInk } from "@/lib/server/signature-ink";
import { audit } from "@/lib/server/audit";
import { notifyTrackingMilestone } from "@/lib/server/tracking-notify";
import {
  requireCustomerMembership,
  requireTenantRole,
  signIn,
  signOut,
} from "@/lib/server/auth";
import { resolveHomePath } from "@/lib/server/home-path";
import { getDb } from "@/lib/server/db";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { lockTenantForCreate, nextReference } from "@/lib/server/trip-creation";
import { headers } from "next/headers";
import { keyedHash } from "@/lib/server/crypto";
import { clientIpFromHeaders } from "@/lib/server/http-security";
import { enforceRateLimit, isRateLimited } from "@/lib/server/rate-limit";
import { logger } from "@/lib/server/logger";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { generateProofOfDeliveryPdf } from "@/lib/server/pod-pdf";
import {
  getStorageBucket,
  isValidSignaturePng,
  uploadBuffer,
  UploadRejectedError,
  validateUploadedFile,
} from "@/lib/server/storage";
import { processUploadThroughPipeline } from "@/lib/server/file-pipeline";
import { findBlockingOrderCodes } from "@/lib/server/maintenance-data";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

const LOGIN_DELAY_MS = 250;
/** Intentos fallidos por cuenta en la ventana larga antes de pedir esperar (SEG-04). */
const LOGIN_MAX_FAILURES = 10;
const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
/** Intentos (buenos o malos) por IP y minuto. */
const LOGIN_IP_LIMIT_PER_MINUTE = 120;

async function constantDelay() {
  await new Promise((resolve) => setTimeout(resolve, LOGIN_DELAY_MS));
}

export async function loginAction(_: unknown, formData: FormData) {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    await constantDelay();
    return { message: "Ingresa correo y contraseña válidos." };
  }

  const email = parsed.data.email.toLowerCase();
  const ip = clientIpFromHeaders(await headers());
  const rate = await enforceRateLimit({
    scope: "auth.login",
    key: email,
    limit: 30,
    windowSeconds: 60,
  });
  // SEG-04: el límite por correo no frena a quien prueba una contraseña común contra muchos correos. Este cuenta
  // todos los intentos de una misma IP (holgado para una oficina detrás de un NAT) y el de fallos frena el
  // relleno de credenciales contra una cuenta aunque cambie de IP.
  const ipRate = await enforceRateLimit({ scope: "auth.login.ip", key: ip, limit: LOGIN_IP_LIMIT_PER_MINUTE, windowSeconds: 60 });
  const lockedByFailures = await isRateLimited({ scope: "auth.login.fail", key: email, limit: LOGIN_MAX_FAILURES });
  if (!rate.allowed || !ipRate.allowed || lockedByFailures) {
    logger.warn("login rate limited", { emailHash: keyedHash(email, "login-email"), byIp: !ipRate.allowed, byFailures: lockedByFailures });
    await constantDelay();
    return {
      message: lockedByFailures
        ? "Demasiados intentos fallidos. Espere unos minutos o restablezca su contraseña."
        : "Demasiados intentos. Reintente en unos segundos.",
    };
  }

  const result = await signIn(email, parsed.data.password);
  if (!result.ok) {
    await enforceRateLimit({
      scope: "auth.login.fail",
      key: email,
      limit: LOGIN_MAX_FAILURES,
      windowSeconds: LOGIN_FAILURE_WINDOW_SECONDS,
    });
    logger.security("login failed", { service: "auth", outcome: "INVALID_CREDENTIALS", emailHash: keyedHash(email, "login-email") });
    await constantDelay();
    return { message: result.message };
  }

  if (result.mfaRequired) {
    redirect("/mfa/verify");
  }

  const user = await getDb().user.findUnique({ where: { email }, select: { id: true } });
  if (!user) redirect("/login");
  // Volver a la invitación que la persona estaba aceptando (solo esa ruta exacta; ver next-path.ts).
  redirect(await resolveHomePath(user.id, safeNextPath(formData.get("next"))));
}

export async function logoutAction() {
  await signOut();
  redirect("/login");
}

// (AUTZ-05) `createTenantAction` y `startSupportModeAction` se retiraron: el alta de empresas vive en tenant-actions.ts
// y las sesiones de soporte, con caducidad, en support-actions.ts.

/**
 * Fecha requerida del portal (`datetime-local`): hora de pared de Panamá, no la zona del proceso
 * (ADR-038). Acepta también solo la fecha (`YYYY-MM-DD`), como medianoche de Panamá: era válida con el
 * `min(10)` anterior y así no se rechaza lo que antes se aceptaba.
 */
function parseRequestedDate(value: string): Date | null {
  return parseTenantLocal(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value);
}

/** Intentos para crear la solicitud si otra alta sin bloqueo ocupa la misma referencia (P2002). */
const SERVICE_REQUEST_CREATE_ATTEMPTS = 3;

const requestSchema = z.object({
  serviceTypeId: z.string({ error: "Seleccione el tipo de servicio." }).uuid("Seleccione el tipo de servicio."),
  origin: requiredText("el origen", 3, 300),
  destination: requiredText("el destino", 3, 300),
  // Una fecha inválida falla la validación como cualquier otro campo (antes llegaba a Prisma como
  // `Invalid Date` y terminaba en un error 500).
  requestedDate: z
    .string({ error: "Escriba la fecha requerida." })
    .trim()
    .min(10, "La fecha requerida no es válida.")
    .transform((value, ctx) => {
      const date = parseRequestedDate(value);
      if (!date) {
        ctx.addIssue({ code: "custom", message: "La fecha requerida no es válida." });
        return z.NEVER;
      }
      return date;
    }),
  priority: z.enum(["NORMAL", "URGENT"], { error: "Seleccione la prioridad." }).default("NORMAL"),
  contactName: requiredText("el nombre de contacto", 2, 120),
  contactPhone: requiredText("el teléfono de contacto", 3, 40),
  intent: z.enum(["DRAFT", "REQUESTED"]).default("REQUESTED"),
  idempotencyKey: z.string().min(12).optional(),
  customerNotes: optionalText("las notas", 2000),
});

/** Solo para los tipos de servicio que piden datos de contenedor (`requiresContainerData`). */
const containerRequestSchema = requestSchema.extend({
  containerNumber: requiredText("el número de contenedor", 4, 120),
  containerSize: requiredText("el tamaño del contenedor", 2, 120),
  containerType: requiredText("el tipo de contenedor", 2, 120),
  shippingLine: requiredText("la naviera", 2, 120),
  terminal: requiredText("la terminal", 2, 120),
  sealNumber: requiredText("el número de sello", 2, 120),
  loadStatus: z.enum(["LOADED", "EMPTY"], { error: "Seleccione si va cargado o vacío." }),
  emptyReturnRequired: choice(["YES", "NO"], "si hay retorno de vacío"),
  bookingReference: requiredText("el booking", 2, 120),
});

export async function createServiceRequestAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, customerAccount } = await requireCustomerMembership(tenantSlug, ["CUSTOMER_ADMIN"]);
  const db = getDb();
  // El FK de ServiceRequest solo apunta a service_types.id: un UUID ajeno pasaria.
  // El tipo de servicio debe ser un tipo activo de ESTE tenant. Se lee antes de validar porque
  // decide si los datos del contenedor son obligatorios.
  const chosen = requestSchema.shape.serviceTypeId.safeParse(formData.get("serviceTypeId"));
  const serviceType = chosen.success
    ? await db.serviceType.findFirst({
        where: { id: chosen.data, tenantId: tenant.id, active: true },
        select: { id: true, requiresContainerData: true },
      })
    : null;
  const withContainer = serviceType?.requiresContainerData === true;
  const form = parseForm(withContainer ? containerRequestSchema : requestSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;
  const container = withContainer ? (parsed as z.output<typeof containerRequestSchema>) : null;
  const clientRequestKey = parsed.idempotencyKey ?? randomUUID();

  if (!serviceType) {
    const message = "Ese tipo de servicio no está disponible. Elija otro.";
    return actionError(message, { fieldErrors: { serviceTypeId: message } });
  }

  const existing = await db.serviceRequest.findFirst({
    where: {
      tenantId: tenant.id,
      customerAccountId: customerAccount.id,
      clientRequestKey,
    },
  });
  if (existing) {
    revalidatePath(`/t/${tenantSlug}/portal`);
    return actionOk("Esa solicitud ya estaba registrada.");
  }

  // La referencia sale del MAXIMO del sufijo bajo el bloqueo del tenant (ADR-038), no de `count()+1`:
  // sin carreras entre altas simultaneas y sin chocar tras un borrado. Si aun asi otra alta sin bloqueo
  // ocupa la misma referencia (P2002), se reintenta TODA la transaccion con una referencia nueva.
  const createRequest = () =>
    db.$transaction(
      async (tx) => {
        await lockTenantForCreate(tx, tenant.id);
        const reference = await nextReference(tx, { tenant, kind: "SR" });
        return tx.serviceRequest.create({
          data: {
            tenantId: tenant.id,
            customerAccountId: customerAccount.id,
            serviceTypeId: serviceType.id,
            reference,
            status: parsed.intent,
            origin: parsed.origin,
            destination: parsed.destination,
            requestedDate: parsed.requestedDate,
            priority: parsed.priority,
            clientRequestKey,
            cargoDetails: {
              contact: {
                name: parsed.contactName,
                phone: parsed.contactPhone,
              },
              ...(container
                ? {
                    container: {
                      number: container.containerNumber,
                      size: container.containerSize,
                      type: container.containerType,
                      shippingLine: container.shippingLine,
                      terminal: container.terminal,
                      sealNumber: container.sealNumber,
                      loadStatus: container.loadStatus,
                      emptyReturnRequired: container.emptyReturnRequired === "YES",
                      bookingReference: container.bookingReference,
                    },
                  }
                : {}),
            },
            customerNotes: parsed.customerNotes,
            createdById: user.id,
          },
        });
      },
      // El bloqueo del tenant puede esperar a otra alta en curso (p. ej. una importacion).
      { timeout: 10_000, maxWait: 5_000 },
    );
  let request: Awaited<ReturnType<typeof createRequest>>;
  for (let attempt = 1; ; attempt += 1) {
    try {
      request = await createRequest();
      break;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Doble envio con la misma clave de idempotencia (dos envios simultaneos pasaron el pre-chequeo):
      // la solicitud ya existe, no es un error. Se consulta ante CUALQUIER P2002, sin depender de que el
      // motor informe cual restriccion fallo (`meta.target`). Solo cuenta si es de ESTE cliente: la clave es
      // unica por empresa y una clave ajena no debe fingir exito sin haber creado nada.
      const duplicate = await db.serviceRequest.findFirst({
        where: { tenantId: tenant.id, customerAccountId: customerAccount.id, clientRequestKey },
        select: { id: true },
      });
      if (duplicate) {
        revalidatePath(`/t/${tenantSlug}/portal`);
        return actionOk("Esa solicitud ya estaba registrada.");
      }
      // La clave ya es de otro cliente: reintentar nunca lo resuelve. Con la referencia ocupada si: la
      // proxima vuelta calcula una nueva (el bloqueo del tenant ya la hace casi imposible).
      if (isUniqueViolation(error, "clientRequestKey") || attempt >= SERVICE_REQUEST_CREATE_ATTEMPTS) throw error;
    }
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: "CUSTOMER_ADMIN",
    action: "service_request.create",
    entity: "ServiceRequest",
    entityId: request.id,
    after: request,
  });

  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: customerAccount.id,
    channel: "PORTAL",
    recipient: "operations",
    subject: `Nueva solicitud ${request.reference}`,
    body: `${customerAccount.name} solicitó transporte de ${request.origin} a ${request.destination}.`,
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: customerAccount.id,
    channel: "EMAIL",
    recipient: tenant.branding?.supportMail ?? "",
    subject: `Solicitud ${request.reference} enviada`,
    body: `${customerAccount.name} envió una solicitud ${request.priority} para ${request.origin} -> ${request.destination}.`,
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: customerAccount.id,
    channel: "MOCK_WHATSAPP",
    recipient: parsed.contactPhone,
    subject: `Solicitud ${request.reference}`,
    body: `Recibimos tu solicitud ${request.reference}.`,
  });

  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(
    parsed.intent === "DRAFT" ? `Borrador ${request.reference} guardado.` : `Solicitud ${request.reference} enviada.`,
  );
}

const assignmentSchema = z.object({
  tripId: z.string().uuid(),
  vehicleId: z.string().uuid(),
  // El select de equipo puede llegar vacio ("Sin equipo") o ausente: ambos significan "sin equipo".
  equipmentId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().uuid().optional()),
  driverId: z.string().uuid(),
  // Opcional: si falta se conserva la hora del viaje (el formulario ya no la reenvia; antes se
  // reinterpretaba en la zona del servidor y desplazaba la hora en cada reasignacion).
  scheduledAt: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().min(10).optional()),
  notes: z.string().optional(),
});

export async function assignTripAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, ["DISPATCHER", "TENANT_OWNER", "OPERATIONS_MANAGER"]);
  const parsedInput = assignmentSchema.safeParse({
    tripId: toRecordId(formData.get("tripId")),
    vehicleId: formData.get("vehicleId"),
    equipmentId: formData.get("equipmentId"),
    driverId: formData.get("driverId"),
    scheduledAt: formData.get("scheduledAt"),
    notes: formData.get("notes")?.toString(),
  });
  if (!parsedInput.success) return actionError("Seleccione vehículo y conductor (y equipo, si el servicio lo requiere) antes de asignar.");
  const parsed = parsedInput.data;
  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: parsed.tripId, tenantId: tenant.id },
    include: { serviceType: true },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");

  if (!ASSIGNABLE_TRIP_STATUSES.includes(trip.status)) {
    return actionError(`El viaje ya no admite asignación: está en "${tripStatusLabel[trip.status]}".`);
  }

  // Equipo: solo se exige si el tipo de servicio lo requiere. NUNCA se consulta con un id indefinido:
  // Prisma descarta `undefined` del where y devolveria el primer equipo del tenant.
  if (trip.serviceType.requiresEquipment && !parsed.equipmentId) {
    return actionError("Seleccione el equipo: este servicio lo requiere.");
  }
  const [vehicle, equipment, driver] = await Promise.all([
    db.vehicle.findFirst({ where: { id: parsed.vehicleId, tenantId: tenant.id } }),
    parsed.equipmentId
      ? db.equipment.findFirst({ where: { id: parsed.equipmentId, tenantId: tenant.id } })
      : Promise.resolve(null),
    db.driver.findFirst({ where: { id: parsed.driverId, tenantId: tenant.id } }),
  ]);
  if (!vehicle || !driver || (parsed.equipmentId && !equipment)) {
    return actionError("Vehículo, equipo o conductor no encontrado en esta empresa.");
  }
  const unavailable = [
    vehicle.status !== "AVAILABLE" ? `vehículo ${vehicle.code}` : null,
    equipment && equipment.status !== "AVAILABLE" ? `equipo ${equipment.code}` : null,
    driver.status !== "AVAILABLE" ? `conductor ${driver.code}` : null,
  ].filter(Boolean);
  if (unavailable.length > 0) return actionError(`No disponible: ${unavailable.join(", ")}.`);

  const authorizations = Array.isArray(driver.authorizations) ? driver.authorizations.map(String) : [];
  if (authorizations.length > 0 && !authorizations.includes(trip.serviceType.code)) {
    return actionError(`El conductor ${driver.code} no está autorizado para el servicio "${trip.serviceType.name}".`);
  }

  const now = new Date();
  const assetKeys = [
    `VEHICULO:${vehicle.code}`,
    ...(equipment ? [`EQUIPO:${equipment.code}`] : []),
    `CONDUCTOR:${driver.code}`,
  ];
  const exceptionCandidates = await db.complianceException.findMany({
    where: {
      tenantId: tenant.id,
      revokedAt: null,
      OR: [
        { scope: "TRIP", targetKey: trip.id },
        { scope: "ASSET", targetKey: { in: assetKeys } },
      ],
    },
    select: { gate: true, scope: true, targetKey: true, expiresAt: true, revokedAt: true },
  });
  const targetKeys = { tripId: trip.id, assetKeys };
  const maintenanceExempt = hasActiveException(exceptionCandidates, "MAINTENANCE", targetKeys, now);
  const complianceExempt = hasActiveException(exceptionCandidates, "COMPLIANCE", targetKeys, now);

  // Guarda determinista: un activo con orden abierta bloqueante no puede asignarse.
  if (!maintenanceExempt) {
    const blockingCodes = await findBlockingOrderCodes(tenant.id, vehicle.code, equipment?.code);
    if (blockingCodes.length > 0) {
      const codes = blockingCodes.join(", ");
      return actionError(
        `Mantenimiento bloqueante abierto para ${codes}. Cierre la orden o registre una excepción aprobada.`,
      );
    }
  }

  // Guarda determinista: documentos de cumplimiento bloqueantes vencidos/suspendidos
  // /rechazados impiden la asignación, salvo excepción aprobada vigente. Los que siguen sin
  // verificar solo avisan (D5).
  let unverifiedNotice = "";
  if (!complianceExempt) {
    const complianceDocs = await db.complianceDocument.findMany({
      where: {
        tenantId: tenant.id,
        blocksDispatch: true,
        OR: [
          // Sin distinguir mayúsculas, como el semáforo y hazmat.
          { entityType: "CONDUCTOR", entityId: { in: [driver.code].filter(Boolean), mode: "insensitive" } },
          { entityType: "VEHICULO", entityId: { in: [vehicle.code, vehicle.plate].filter(Boolean), mode: "insensitive" } },
          ...(equipment
            ? [{ entityType: "EQUIPO" as const, entityId: { in: [equipment.code].filter(Boolean), mode: "insensitive" as const } }]
            : []),
        ],
      },
      select: {
        status: true,
        expiresAt: true,
        alertDaysBefore: true,
        blocksDispatch: true,
        entityType: true,
        entityId: true,
        name: true,
      },
    });
    const blockingCompliance = blockingDocumentsNow(complianceDocs, now);
    if (blockingCompliance.length > 0) {
      const names = blockingCompliance.map((doc) => `${doc.name} (${doc.entityId})`).join(", ");
      return actionError(`Documentos de cumplimiento bloqueantes: ${names}. Renuévelos o registre una excepción aprobada.`);
    }
    const unverified = unverifiedDocumentsNow(complianceDocs, now);
    if (unverified.length > 0) {
      unverifiedNotice = ` Aviso: documentos sin verificar: ${unverified.map((doc) => `${doc.name} (${doc.entityId})`).join(", ")}.`;
    }
  }

  // Hora de pared de Panama (no la zona del servidor). Sin fecha, se conserva la del viaje.
  const scheduledAt = parsed.scheduledAt ? parseTenantLocal(parsed.scheduledAt) : trip.scheduledAt;
  if (!scheduledAt || Number.isNaN(scheduledAt.getTime())) return actionError("La fecha programada no es válida.");
  const requested = { start: scheduledAt, durationSeconds: trip.expectedDuration };

  // Seccion critica: se bloquean (FOR UPDATE) el viaje y los tres recursos en
  // orden fijo (viaje -> vehiculo -> equipo -> conductor) para que dos
  // asignaciones concurrentes no reserven el mismo recurso. Con READ COMMITTED,
  // la consulta de conflicto posterior al bloqueo ve lo que confirmo la otra
  // transaccion. El orden fijo evita deadlocks.
  type AssignOutcome =
    | { kind: "stale"; status: TripStatus | null }
    | { kind: "conflict"; reference: string; resource: string }
    | { kind: "unavailable"; names: string }
    | { kind: "maintenance"; codes: string }
    | { kind: "ok"; updated: Trip; fromStatus: TripStatus };
  const outcome: AssignOutcome = await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ status: TripStatus }[]>`
      SELECT status FROM trips WHERE id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const lockedStatus = locked[0]?.status ?? null;
    if (!lockedStatus || !ASSIGNABLE_TRIP_STATUSES.includes(lockedStatus)) return { kind: "stale", status: lockedStatus };
    await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${vehicle.id}::uuid FOR UPDATE`;
    if (equipment) await tx.$queryRaw`SELECT id FROM equipment WHERE id = ${equipment.id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driver.id}::uuid FOR UPDATE`;

    // DB-06: lo leído antes de la transacción pudo cambiar (baja del activo o una orden de taller nueva). Con las
    // filas ya bloqueadas se relee y manda lo de ahora.
    const current = await Promise.all([
      tx.vehicle.findFirst({ where: { id: vehicle.id, tenantId: tenant.id }, select: { code: true, status: true } }),
      equipment ? tx.equipment.findFirst({ where: { id: equipment.id, tenantId: tenant.id }, select: { code: true, status: true } }) : null,
      tx.driver.findFirst({ where: { id: driver.id, tenantId: tenant.id }, select: { code: true, status: true } }),
    ]);
    const gone = [
      current[0]?.status !== "AVAILABLE" ? `vehículo ${vehicle.code}` : null,
      equipment && current[1]?.status !== "AVAILABLE" ? `equipo ${equipment.code}` : null,
      current[2]?.status !== "AVAILABLE" ? `conductor ${driver.code}` : null,
    ].filter(Boolean);
    if (gone.length > 0) return { kind: "unavailable", names: gone.join(", ") };
    if (!maintenanceExempt) {
      const blocking = await findBlockingOrderCodes(tenant.id, vehicle.code, equipment?.code, tx);
      if (blocking.length > 0) return { kind: "maintenance", codes: blocking.join(", ") };
    }

    const conflict = await findResourceConflict(tx, {
      tenantId: tenant.id,
      tripId: trip.id,
      vehicle,
      equipment,
      driver,
      requested,
      now,
    });
    if (conflict) return { kind: "conflict", ...conflict };

    await tx.tripAssignment.updateMany({
      where: { tenantId: tenant.id, tripId: trip.id, active: true },
      data: { active: false },
    });
    await tx.tripAssignment.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        vehicleId: vehicle.id,
        equipmentId: equipment?.id ?? null,
        driverId: driver.id,
        assignedById: user.id,
        scheduledAt,
        notes: parsed.notes,
      },
    });

    const reassigned = lockedStatus === "DRIVER_CONFIRMED" || lockedStatus === "ASSIGNED";
    const updated = await tx.trip.update({
      where: { id: trip.id },
      data: {
        vehicleId: vehicle.id,
        // null explicito: al reasignar sin equipo se limpia el anterior (con undefined se conservaria).
        equipmentId: equipment?.id ?? null,
        driverId: driver.id,
        scheduledAt,
        // Una reasignacion vuelve a ASSIGNED: el nuevo conductor debe confirmar.
        status: "ASSIGNED",
        customerVisibleStatus: customerVisibleStatus.ASSIGNED,
        events: {
          create: {
            tenantId: tenant.id,
            actorId: user.id,
            fromStatus: lockedStatus,
            toStatus: "ASSIGNED",
            note: reassigned ? "Recursos reasignados." : equipment ? "Unidad, equipo y conductor asignados." : "Unidad y conductor asignados.",
            visibleToCustomer: true,
          },
        },
      },
    });
    return { kind: "ok", updated, fromStatus: lockedStatus };
  });

  if (outcome.kind === "stale") {
    return actionError(
      outcome.status
        ? `El viaje cambio a "${tripStatusLabel[outcome.status]}" mientras asignaba. No se aplicaron cambios.`
        : "El viaje ya no existe.",
    );
  }
  if (outcome.kind === "unavailable") return actionError(`No disponible: ${outcome.names}. No se aplicaron cambios.`);
  if (outcome.kind === "maintenance") {
    return actionError(`Mantenimiento bloqueante abierto para ${outcome.codes}. Cierre la orden o registre una excepción aprobada.`);
  }
  if (outcome.kind === "conflict") {
    return actionError(
      `Conflicto de agenda: ${outcome.resource} ya está asignado al viaje ${outcome.reference}, a menos de ${ASSIGNMENT_CONFLICT_WINDOW_MS / 3_600_000} h o todavía sin terminar.`,
    );
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "trip.assign",
    entity: "Trip",
    entityId: trip.id,
    before: trip,
    after: outcome.updated,
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "PORTAL",
    recipient: driver.name,
    subject: `Viaje asignado ${trip.reference}`,
    body: `Se asignó conductor, equipo y vehículo para ${trip.origin} -> ${trip.destination}.`,
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "EMAIL",
    recipient: tenant.branding?.supportMail ?? "",
    subject: `Asignación ${trip.reference}`,
    body: `Asignado a ${driver.name} con ${vehicle.code}${equipment ? ` y ${equipment.code}` : ""}.`,
  });
  // Layout: refresca todas las vistas del tenant (/trips, /requests, /driver, /portal...).
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk(
    `Viaje ${trip.reference} asignado a ${driver.name} con ${vehicle.code}${equipment ? ` y ${equipment.code}` : ""}.${unverifiedNotice}`,
  );
}

/** Texto que ve el cliente en la linea de tiempo para transiciones de excepcion. */
const customerExceptionNote: Partial<Record<TripStatus, string>> = {
  CANCELLED: "Servicio cancelado por operaciones.",
  DELIVERY_FAILED: "La entrega no pudo completarse. Operaciones coordinara el siguiente paso.",
  IN_TRANSIT: "Nuevo intento de entrega o retorno en curso.",
};

const TRIP_ACTOR_ROLES: readonly TenantRole[] = [
  "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER",
];

export async function transitionTripAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  // SEG-05: la misma regla que las páginas (membresía y, para propietario y administrador, segundo factor).
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...TRIP_ACTOR_ROLES]);
  const tripId = toRecordId(formData.get("tripId"));
  const nextStatus = String(formData.get("nextStatus") ?? "") as TripStatus;
  const note = String(formData.get("note") ?? "").slice(0, 500);
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000);
  const db = getDb();
  const trip = await db.trip.findFirst({ where: { id: tripId, tenantId: tenant.id }, include: { proof: true } });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");

  const role: TenantRole = membership.role;
  let driverId: string | null = null;
  if (role === "DRIVER") {
    const driver = await db.driver.findFirst({ where: { tenantId: tenant.id, userId: user.id } });
    if (!driver || trip.driverId !== driver.id) return actionError("Este viaje no está asignado a usted.");
    driverId = driver.id;
  }
  if (!tripStatusLabel[nextStatus]) return actionError("Seleccione un estado válido.");
  if (nextStatus === "ASSIGNED") {
    return actionError("«Unidad asignada» se alcanza con «Asignar», que comprueba conductor, vehículo, documentos y mantenimiento.");
  }
  // La evidencia enviada/aprobada exige firma, archivo y POD: solo la mueven
  // submitProofAction y approveProofAction, nunca un cambio de estado generico.
  if (requiresDedicatedFlow(nextStatus)) {
    return actionError(
      "La evidencia se registra con el formulario de evidencia y se aprueba con \"Aprobar evidencia y generar POD\". No se puede forzar con un cambio de estado.",
    );
  }
  if (!canTransition(trip.status, nextStatus, role)) {
    return actionError(
      `No se puede pasar de "${tripStatusLabel[trip.status]}" a "${tripStatusLabel[nextStatus]}" con su rol.`,
    );
  }
  // El cierre exige la evidencia aprobada y el POD generado.
  if (nextStatus === "CLOSED" && !canCloseTrip(trip)) {
    return actionError("No se puede cerrar el servicio sin la evidencia aprobada y su POD.");
  }
  const requiresReason = transitionRequiresReason(trip.status, nextStatus, role);
  if (requiresReason && reason.length < MIN_REASON_LENGTH) {
    return actionError("Escriba el motivo (mínimo 5 caracteres). Queda en la auditoría y no lo ve el cliente.");
  }

  const applied = await db.$transaction(async (tx) => {
    // Bloqueo optimista: si el estado cambio desde la lectura (otro usuario o
    // la cola offline del conductor), el update afecta 0 filas.
    const result = await tx.trip.updateMany({
      where: { id: trip.id, tenantId: tenant.id, status: trip.status, ...(driverId ? { driverId } : {}) },
      data: {
        status: nextStatus,
        customerVisibleStatus: customerVisibleStatus[nextStatus],
        simulationStartedAt: nextStatus === "EN_ROUTE_TO_ORIGIN" ? new Date() : undefined,
      },
    });
    if (result.count === 0) return false;
    await tx.tripEvent.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        actorId: user.id,
        fromStatus: trip.status,
        toStatus: nextStatus,
        note: requiresReason ? (customerExceptionNote[nextStatus] ?? note) : note,
        reason: requiresReason ? reason : null,
        visibleToCustomer: true,
      },
    });
    if (nextStatus === "CANCELLED") {
      await tx.tripAssignment.updateMany({
        where: { tenantId: tenant.id, tripId: trip.id, active: true },
        data: { active: false },
      });
    }
    return true;
  });

  if (!applied) {
    const current = await db.trip.findFirst({ where: { id: trip.id, tenantId: tenant.id }, select: { status: true } });
    return actionError(
      current
        ? `El viaje cambio a "${tripStatusLabel[current.status]}" mientras trabajaba. No se aplicaron cambios.`
        : "El viaje ya no existe.",
    );
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: nextStatus === "CANCELLED" ? "trip.cancel" : requiresReason ? "trip.exception" : "trip.transition",
    entity: "Trip",
    entityId: trip.id,
    before: { status: trip.status },
    after: { status: nextStatus, ...(requiresReason ? { reason } : {}) },
  });
  if (requiresReason) {
    await sendLocalNotification({
      tenantId: tenant.id,
      customerAccountId: trip.customerAccountId,
      channel: "PORTAL",
      recipient: "customer",
      subject: `${trip.reference}: ${customerVisibleStatus[nextStatus]}`,
      body: customerExceptionNote[nextStatus] ?? customerVisibleStatus[nextStatus],
    });
  }
  // Correos de hito del seguimiento al cliente final (ADR-043): nunca lanza ni bloquea el cambio de estado.
  await notifyTrackingMilestone({ tenantId: tenant.id, tripId: trip.id, toStatus: nextStatus });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(`${trip.reference}: ${tripStatusLabel[nextStatus]}.`);
}

export async function reportIncidentAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...INCIDENT_REPORT_ROLES]);
  const tripId = toRecordId(formData.get("tripId"));
  const customerMessage = String(formData.get("customerMessage") ?? "").slice(0, 500);
  const internalDescription = String(formData.get("internalDescription") ?? "").slice(0, 500);
  const db = getDb();
  // AUTZ-01: el conductor solo sobre un viaje suyo sin cerrar; la misma regla que la sincronización sin conexión.
  const trip = await db.trip.findFirst({
    where: {
      id: tripId,
      tenantId: tenant.id,
      ...(membership.role === "DRIVER" ? { driver: { userId: user.id }, status: { notIn: [...TERMINAL_TRIP_STATUSES] } } : {}),
    },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");

  const incident = await db.incident.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: trip.customerAccountId,
      tripId: trip.id,
      category: String(formData.get("category") ?? "Retraso").slice(0, 64),
      priority: "MEDIUM",
      internalDescription: internalDescription || customerMessage || "Incidencia registrada.",
      customerMessage: customerMessage || null,
      visibleToCustomer: Boolean(customerMessage),
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "incident.create",
    entity: "Incident",
    entityId: incident.id,
    after: incident,
  });
  revalidatePath(`/t/${tenantSlug}`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  redirect(`/t/${tenantSlug}`);
}

export async function submitProofAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...EVIDENCE_SUBMITTER_ROLES]);
  const tripId = toRecordId(formData.get("tripId"));
  const receiverName = String(formData.get("receiverName") ?? "").trim();
  const observation = String(formData.get("observation") ?? "");
  const signatureData = String(formData.get("signatureData") ?? "");
  const evidenceFile = formData.get("evidenceFile");
  const availablePhotoIdsRaw = String(formData.get("availablePhotoIds") ?? "");
  const db = getDb();
  const trip = await db.trip.findFirst({ where: { id: tripId, tenantId: tenant.id }, include: { proof: true } });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");

  const driver = await db.driver.findFirst({ where: { tenantId: tenant.id, userId: user.id } });
  if (membership.role === "DRIVER" && trip.driverId !== driver?.id) return actionError("Este viaje no está asignado a usted.");
  if (!EVIDENCE_SUBMITTABLE_STATUSES.includes(trip.status)) {
    return actionError(`No se puede registrar evidencia con el viaje en "${tripStatusLabel[trip.status]}".`);
  }
  if (trip.proof?.status === "APPROVED") return actionError("La evidencia de este viaje ya fue aprobada.");
  if (!receiverName) return actionError("Escriba el nombre de quien recibe la carga.");
  if (receiverName.length < 2) return actionError("Escriba el nombre completo de quien recibe la carga.");
  if (!isValidSignaturePng(signatureData) || !(await signatureHasInk(signatureData))) {
    return actionError("El receptor debe firmar en el recuadro antes de enviar la evidencia.");
  }
  if (!(evidenceFile instanceof File) || evidenceFile.size === 0) {
    return actionError("Adjunte una fotografía o documento de evidencia.");
  }
  let validated;
  try {
    validated = await validateUploadedFile(evidenceFile);
  } catch (error) {
    if (error instanceof UploadRejectedError) return actionError(error.message);
    throw error;
  }
  const { filename, buffer, mimeType } = validated;

  // DB-11: enviar, aprobar y rechazar toman las filas en el mismo orden (prueba y después viaje). Una aprobación
  // en curso termina primero y aquí se ve; nada se sobrescribe sobre una evidencia ya aprobada.
  const saved = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM proofs_of_delivery WHERE trip_id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const [locked] = await tx.$queryRaw<{ status: TripStatus }[]>`
      SELECT status FROM trips WHERE id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const before = await tx.proofOfDelivery.findUnique({
      where: { tripId: trip.id },
      select: { receiverName: true, observation: true, status: true },
    });
    if (before?.status === "APPROVED" || !locked || !EVIDENCE_SUBMITTABLE_STATUSES.includes(locked.status)) return null;
    const proof = await tx.proofOfDelivery.upsert({
      where: { tripId: trip.id },
      create: {
        tenantId: tenant.id,
        tripId: trip.id,
        receiverName,
        observation,
        signatureSvg: signatureData,
        status: "SUBMITTED",
      },
      // COD-22: el estado y el motivo de rechazo cambian solo cuando el archivo ya subió.
      update: { receiverName, observation, signatureSvg: signatureData },
    });
    return { proof, before };
  });
  if (!saved) return actionError("La evidencia o el viaje cambiaron mientras enviaba. Recargue la página.");
  const { proof, before } = saved;

  const targetKey = `tenants/${tenant.slug}/trips/${trip.reference}/evidence/${Date.now()}-${randomUUID().slice(0, 8)}-${filename}`;
  const pipelineResult = await processUploadThroughPipeline({
    tenantId: tenant.id,
    tripId: trip.id,
    proofId: proof.id,
    uploadedById: user.id,
    filename,
    mimeType,
    buffer,
    targetKey,
  });

  if (pipelineResult.verdict === "INFECTED") {
    logger.warn("infected evidence file rejected", {
      tenantId: tenant.id,
      tripId: trip.id,
      fileAttachmentId: pipelineResult.fileAttachmentId,
    });
    return actionError("El archivo fue bloqueado por el antivirus. Capture otra fotografía.");
  }
  if (pipelineResult.objectKey) {
    await db.document.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: trip.customerAccountId,
        tripId: trip.id,
        proofId: proof.id,
        filename,
        mimeType: mimeType,
        sizeBytes: pipelineResult.sizeBytes,
        bucket: getStorageBucket(),
        objectKey: pipelineResult.objectKey,
        // La evidencia del conductor no es visible al cliente hasta que operaciones
        // la apruebe (approveProofAction la publica junto con el POD).
        visibility: EVIDENCE_DOCUMENT_VISIBILITY,
        uploadedById: user.id,
      },
    });
  }

  const availablePhotoIds = availablePhotoIdsRaw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (availablePhotoIds.length > 0) {
    const validAttachments = await db.fileAttachment.findMany({
      where: {
        id: { in: availablePhotoIds },
        tenantId: tenant.id,
        tripId: trip.id,
        status: "AVAILABLE",
        // CR-01: una foto que operaciones ya rechazó no vuelve a ligarse aunque el teléfono la siga enviando.
        rejectedAt: null,
      },
      select: { objectKey: true },
    });
    const objectKeys = validAttachments.map((a) => a.objectKey).filter(Boolean) as string[];
    if (objectKeys.length > 0) {
      await db.document.updateMany({
        where: {
          tenantId: tenant.id,
          tripId: trip.id,
          objectKey: { in: objectKeys },
          proofId: null,
        },
        // Al ligarlas a la prueba quedan en revision: INTERNAL hasta la aprobacion.
        data: { proofId: proof.id, visibility: EVIDENCE_DOCUMENT_VISIBILITY },
      });
    }
  }

  let submitted = true;
  try {
    await db.$transaction(async (tx) => {
      // DB-11: si la aprobaron mientras subía el archivo, no vuelve a «En revisión».
      const claimed = await tx.proofOfDelivery.updateMany({
        where: { id: proof.id, tenantId: tenant.id, status: { not: "APPROVED" } },
        data: { status: "SUBMITTED", rejectionReason: null },
      });
      const moved = await tx.trip.updateMany({
        where: { id: trip.id, tenantId: tenant.id, status: { in: [...EVIDENCE_SUBMITTABLE_STATUSES] } },
        data: {
          status: "EVIDENCE_SUBMITTED",
          customerVisibleStatus: customerVisibleStatus.EVIDENCE_SUBMITTED,
        },
      });
      if (claimed.count === 0 || moved.count === 0) throw new StaleStateError();
      await tx.tripEvent.create({
        data: {
          tenantId: tenant.id,
          tripId: trip.id,
          actorId: user.id,
          fromStatus: trip.status,
          toStatus: "EVIDENCE_SUBMITTED",
          note: "Evidencia y firma registradas.",
          visibleToCustomer: true,
        },
      });
    });
  } catch (error) {
    if (!(error instanceof StaleStateError)) throw error;
    submitted = false;
  }
  if (!submitted) {
    return actionError("La evidencia o el viaje cambiaron mientras enviaba (aprobación o cancelación). Avise a operaciones.");
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "proof.submit",
    entity: "ProofOfDelivery",
    entityId: proof.id,
    before: before ?? undefined,
    after: proof,
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "PORTAL",
    recipient: "operations",
    subject: `Evidencia recibida ${trip.reference}`,
    body: `El conductor envió evidencia para ${trip.reference}.`,
  });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk("Evidencia y firma enviadas. Operaciones la revisara.");
}

export async function approveProofAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, ["OPERATIONS_MANAGER", "TENANT_OWNER"]);
  const tripId = toRecordId(formData.get("tripId"));
  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId: tenant.id },
    include: {
      tenant: { include: { branding: true } },
      customerAccount: true,
      serviceType: true,
      vehicle: true,
      equipment: true,
      driver: true,
      proof: true,
      documents: true,
      fileAttachments: true,
      events: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");
  if (!trip.proof) return actionError("El viaje no tiene evidencia registrada.");
  if (trip.proof.status !== "SUBMITTED") return actionError("La evidencia ya fue revisada.");
  if (trip.status !== "EVIDENCE_SUBMITTED") {
    return actionError(`No se puede aprobar evidencia con el viaje en "${tripStatusLabel[trip.status]}".`);
  }

  const proofId = trip.proof.id;
  // Evidencia revisada que se publica al cliente junto con el POD (nace INTERNAL).
  const publishDocumentIds = evidenceDocumentIdsToPublish(trip.documents, proofId);
  const published = new Set(publishDocumentIds);

  const pdfObjectKey = `tenants/${tenant.slug}/trips/${trip.reference}/pod/${trip.reference}-pod.pdf`;
  // El POD lista las evidencias autorizadas: se genera con las que esta
  // aprobacion publica, aunque en BD sigan INTERNAL hasta la transaccion.
  const pdfBuffer = await generateProofOfDeliveryPdf({
    ...trip,
    documents: trip.documents.map((document) =>
      published.has(document.id) ? { ...document, visibility: "CUSTOMER_VISIBLE" as const } : document,
    ),
  });

  await uploadBuffer({
    objectKey: pdfObjectKey,
    body: pdfBuffer,
    contentType: "application/pdf",
  });

  let updatedProof;
  try {
    updatedProof = await db.$transaction(async (tx) => {
      const claimed = await tx.proofOfDelivery.updateMany({
        // DB-11: y con los mismos datos con los que se generó el POD; un reenvío entretanto obliga a revisar de nuevo.
        where: {
          id: trip.proof!.id,
          tenantId: tenant.id,
          status: "SUBMITTED",
          receiverName: trip.proof!.receiverName,
          observation: trip.proof!.observation,
          signatureSvg: trip.proof!.signatureSvg,
        },
        data: { status: "APPROVED", approvedAt: new Date(), rejectionReason: null },
      });
      const moved = await tx.trip.updateMany({
        where: { id: trip.id, tenantId: tenant.id, status: "EVIDENCE_SUBMITTED" },
        data: {
          status: "EVIDENCE_APPROVED",
          customerVisibleStatus: customerVisibleStatus.EVIDENCE_APPROVED,
          proofReady: true,
        },
      });
      if (claimed.count === 0 || moved.count === 0) throw new StaleStateError();
      const proof = await tx.proofOfDelivery.findUniqueOrThrow({ where: { id: trip.proof!.id } });
      // Publicacion de la evidencia revisada: solo aqui pasa a CUSTOMER_VISIBLE.
      if (publishDocumentIds.length > 0) {
        await tx.document.updateMany({
          where: {
            id: { in: publishDocumentIds },
            tenantId: tenant.id,
            tripId: trip.id,
            proofId: proof.id,
            visibility: EVIDENCE_DOCUMENT_VISIBILITY,
          },
          data: { visibility: "CUSTOMER_VISIBLE" },
        });
      }
      await tx.document.create({
        data: {
          tenantId: tenant.id,
          customerAccountId: trip.customerAccountId,
          tripId: trip.id,
          proofId: proof.id,
          filename: `${trip.reference}-pod.pdf`,
          mimeType: POD_MIME_TYPE,
          sizeBytes: pdfBuffer.length,
          bucket: getStorageBucket(),
          objectKey: pdfObjectKey,
          visibility: "CUSTOMER_VISIBLE",
          uploadedById: user.id,
        },
      });
      await tx.tripEvent.create({
        data: {
          tenantId: tenant.id,
          tripId: trip.id,
          actorId: user.id,
          fromStatus: trip.status,
          toStatus: "EVIDENCE_APPROVED",
          note: "Evidencia aprobada y POD generado.",
          visibleToCustomer: true,
        },
      });
      return proof;
    });
  } catch (error) {
    if (error instanceof StaleStateError) {
      return actionError("La evidencia o el viaje cambiaron mientras revisaba. Recargue la página.");
    }
    throw error;
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "proof.approve",
    entity: "ProofOfDelivery",
    entityId: updatedProof.id,
    after: { proofId: updatedProof.id, pdfObjectKey },
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "EMAIL",
    recipient: tenant.branding?.supportMail ?? "",
    subject: `POD generado ${trip.reference}`,
    body: `La evidencia de ${trip.reference} fue aprobada y el POD está disponible.`,
  });
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "MOCK_WHATSAPP",
    recipient: trip.customerAccount.name,
    subject: `POD disponible ${trip.reference}`,
    body: `La prueba de entrega ${trip.reference} está disponible en el portal.`,
  });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(`Evidencia aprobada. POD de ${trip.reference} disponible para el cliente.`);
}

export async function rejectProofAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, ["OPERATIONS_MANAGER", "TENANT_OWNER"]);
  const tripId = toRecordId(formData.get("tripId"));
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000);
  if (reason.length < MIN_REASON_LENGTH) return actionError("Escriba el motivo del rechazo para el conductor.");
  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId: tenant.id },
    include: { proof: true },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");
  if (!trip.proof) return actionError("El viaje no tiene evidencia registrada.");
  if (trip.proof.status !== "SUBMITTED") return actionError("La evidencia ya fue revisada.");

  try {
    await db.$transaction(async (tx) => {
      const claimed = await tx.proofOfDelivery.updateMany({
        where: { id: trip.proof!.id, tenantId: tenant.id, status: "SUBMITTED" },
        data: { status: "REJECTED", rejectionReason: reason },
      });
      // El viaje vuelve a "Evidencia pendiente" para que el conductor recapture.
      const moved = await tx.trip.updateMany({
        where: { id: trip.id, tenantId: tenant.id, status: "EVIDENCE_SUBMITTED" },
        data: { status: "EVIDENCE_PENDING", customerVisibleStatus: customerVisibleStatus.EVIDENCE_PENDING },
      });
      if (claimed.count === 0 || moved.count === 0) throw new StaleStateError();
      // La evidencia rechazada no debe quedar expuesta ni re-publicarse en una
      // aprobacion posterior (la nueva captura reutiliza la misma prueba): vuelve
      // a INTERNAL y se desliga de la prueba, conservandose en el viaje.
      // CR-01: se marcan los archivos de la evidencia rechazada para que no vuelvan a ligarse al reenviar.
      const rejectedDocuments = await tx.document.findMany({
        where: {
          tenantId: tenant.id,
          tripId: trip.id,
          proofId: trip.proof!.id,
          NOT: { objectKey: { contains: POD_OBJECT_KEY_SEGMENT } },
        },
        select: { objectKey: true },
      });
      await tx.fileAttachment.updateMany({
        where: {
          tenantId: tenant.id,
          tripId: trip.id,
          OR: [{ proofId: trip.proof!.id }, { objectKey: { in: rejectedDocuments.map((d) => d.objectKey) } }],
        },
        data: { rejectedAt: new Date() },
      });
      await tx.document.updateMany({
        where: {
          tenantId: tenant.id,
          tripId: trip.id,
          proofId: trip.proof!.id,
          // El POD no es evidencia del conductor (se distingue por su clave, no por el MIME).
          NOT: { objectKey: { contains: POD_OBJECT_KEY_SEGMENT } },
        },
        data: { visibility: EVIDENCE_DOCUMENT_VISIBILITY, proofId: null },
      });
      await tx.tripEvent.create({
        data: {
          tenantId: tenant.id,
          tripId: trip.id,
          actorId: user.id,
          fromStatus: trip.status,
          toStatus: "EVIDENCE_PENDING",
          note: "Evidencia rechazada; se solicitó nueva captura.",
          reason,
          visibleToCustomer: false,
        },
      });
    });
  } catch (error) {
    if (error instanceof StaleStateError) {
      return actionError("La evidencia o el viaje cambiaron mientras revisaba. Recargue la página.");
    }
    throw error;
  }
  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "proof.reject",
    entity: "ProofOfDelivery",
    entityId: trip.proof.id,
    after: { reason },
  });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk("Evidencia rechazada. El conductor deberá capturarla de nuevo.");
}
