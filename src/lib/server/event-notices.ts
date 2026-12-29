/**
 * Quién recibe cada aviso dentro de la plataforma y a dónde lleva (bloque E).
 *
 * Se llama DESPUÉS de confirmar el cambio y nunca lanza: un aviso que no se guarda no deshace ni rompe la acción. No
 * depende de los interruptores de correo; sí de la función de plan «Avisos». Sin "use server": no es un endpoint.
 */
import type { TenantRole } from "@/generated/prisma";
import { getRolesForPermission, type TenantPermission } from "@/lib/domain/tenant-permissions";
import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";
import { hasPlanFeature } from "@/lib/server/plan-features";
import { createUserNotice } from "@/lib/server/user-notices";
import { formatDate, sentence } from "@/lib/utils";

async function safely(tenantId: string, run: () => Promise<void>): Promise<void> {
  try {
    if (!(await hasPlanFeature(tenantId, "notifications"))) return;
    await run();
  } catch (error) {
    logger.error("user_notice.failed", {
      service: "notifications",
      tenantId,
      outcome: "FAILED",
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "error",
    });
  }
}

/** Personas activas del equipo con alguno de esos roles. El conductor nunca entra en los avisos de oficina. */
export async function officeRecipients(tenantId: string, roles: TenantRole[]): Promise<string[]> {
  const members = await getDb().tenantMembership.findMany({
    where: { tenantId, active: true, user: { active: true }, role: { in: roles.filter((role) => role !== "DRIVER") } },
    select: { userId: true },
  });
  return members.map((member) => member.userId);
}

type OfficeRule = { prefix: string; kind: string; permission: TenantPermission; path: (reference: string) => string };

const search = (page: string) => (reference: string) => (reference ? `${page}?q=${encodeURIComponent(reference)}` : page);

/**
 * Los avisos a operaciones llegan por `sendLocalNotification` (canal PORTAL, destinatario «operations»). El comienzo
 * del asunto dice de qué trata; uno nuevo que no esté aquí llega a quien asigna viajes y lleva al inicio.
 */
export const OFFICE_RULES: OfficeRule[] = [
  { prefix: "Nueva solicitud ", kind: "request.new", permission: "tenant.requests.manage", path: search("/requests") },
  { prefix: "Solicitud ", kind: "request.updated", permission: "tenant.requests.manage", path: search("/requests") },
  { prefix: "Evidencia recibida ", kind: "evidence.received", permission: "tenant.evidence.approve", path: search("/trips") },
  { prefix: "Incidencia ", kind: "incident.reported", permission: "tenant.trips.exception", path: () => "/incidents" },
  { prefix: "Mensaje para el cliente por revisar ", kind: "incident.message", permission: "tenant.trips.exception", path: () => "/incidents" },
  { prefix: "Salida frenada ", kind: "trip.departure_blocked", permission: "tenant.trips.exception", path: search("/trips") },
];
const OTHER: OfficeRule = { prefix: "", kind: "operations", permission: "tenant.trips.assign", path: () => "" };

export function officeRule(subject: string): { rule: OfficeRule; reference: string } {
  const rule = OFFICE_RULES.find((item) => subject.startsWith(item.prefix)) ?? OTHER;
  const reference = /^[\p{L}\d][\p{L}\d._-]*/u.exec(subject.slice(rule.prefix.length))?.[0] ?? "";
  return { rule, reference };
}

export async function noticeOffice(input: { tenantId: string; subject: string; body: string }) {
  const { tenantId, subject, body } = input;
  await safely(tenantId, async () => {
    const tenant = await getDb().tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
    if (!tenant) return;
    const { rule, reference } = officeRule(subject);
    const href = `/t/${tenant.slug}${rule.path(reference)}`;
    for (const userId of await officeRecipients(tenantId, getRolesForPermission(rule.permission))) {
      await createUserNotice({ tenantId, userId, kind: rule.kind, title: subject, body, href });
    }
  });
}

/** Los mismos hechos que se le envían por correo al conductor. Los demás (p. ej. evidencia rechazada) tienen su aviso. */
const DRIVER_TITLES: Record<string, (reference: string) => string> = {
  assigned: (reference) => `Viaje asignado ${reference}`,
  rescheduled: (reference) => `${reference}: viaje reprogramado`,
  removed: (reference) => `${reference}: ya no tiene este viaje`,
  cancelled: (reference) => `${reference}: viaje cancelado`,
};

export async function noticeDriverAboutTrip(input: { tenantId: string; tripId: string; driverId?: string; event: string }) {
  const { tenantId, tripId, event } = input;
  const title = DRIVER_TITLES[event];
  if (!title) return;
  await safely(tenantId, async () => {
    const db = getDb();
    const trip = await db.trip.findFirst({
      where: { id: tripId, tenantId },
      select: { reference: true, origin: true, destination: true, scheduledAt: true, driverId: true, tenant: { select: { slug: true } } },
    });
    const driverId = input.driverId ?? trip?.driverId;
    if (!trip || !driverId) return;
    const driver = await db.driver.findFirst({ where: { id: driverId, tenantId }, select: { userId: true } });
    if (!driver?.userId) return;
    const member = await db.tenantMembership.findFirst({
      where: { tenantId, userId: driver.userId, active: true, user: { active: true } },
      select: { id: true },
    });
    if (!member) return;
    await createUserNotice({
      tenantId,
      userId: driver.userId,
      kind: `trip.${event}`,
      title: title(trip.reference),
      body: sentence(`${trip.origin} → ${trip.destination}. Fecha programada: ${formatDate(trip.scheduledAt)}`),
      href: `/t/${trip.tenant.slug}/driver`,
    });
  });
}

/** Usuarios activos del portal de esa cuenta de cliente: su campana dice lo mismo que el correo, sin notas internas. */
export async function noticeCustomer(input: { tenantId: string; customerAccountId: string; kind: string; title: string; body: string }) {
  const { tenantId, customerAccountId } = input;
  await safely(tenantId, async () => {
    if (!(await hasPlanFeature(tenantId, "portal"))) return;
    const db = getDb();
    const users = await db.customerMembership.findMany({
      where: { tenantId, customerAccountId, active: true, user: { active: true } },
      select: { userId: true, customerAccount: { select: { tenant: { select: { slug: true } } } } },
    });
    for (const { userId, customerAccount } of users) {
      await createUserNotice({ tenantId, userId, kind: input.kind, title: input.title, body: input.body, href: `/t/${customerAccount.tenant.slug}/portal` });
    }
  });
}

const CUSTOMER_TRIP_TITLES: Record<string, (reference: string) => string> = {
  confirmed: (reference) => `Servicio confirmado ${reference}`,
  rescheduled: (reference) => `${reference}: servicio reprogramado`,
  cancelled: (reference) => `${reference}: servicio cancelado`,
  delivered: (reference) => `${reference}: comprobante de entrega disponible`,
};

export async function noticeCustomerAboutTrip(input: { tenantId: string; tripId: string; event: string }) {
  const { tenantId, tripId, event } = input;
  const title = CUSTOMER_TRIP_TITLES[event];
  if (!title) return;
  await safely(tenantId, async () => {
    const trip = await getDb().trip.findFirst({
      where: { id: tripId, tenantId },
      select: { reference: true, origin: true, destination: true, scheduledAt: true, customerAccountId: true },
    });
    if (!trip) return;
    await noticeCustomer({
      tenantId,
      customerAccountId: trip.customerAccountId,
      kind: `trip.${event}`,
      title: title(trip.reference),
      body: sentence(`${trip.origin} → ${trip.destination}. Fecha programada: ${formatDate(trip.scheduledAt)}`),
    });
  });
}

/** `reason` es el texto que el cliente ya ve en su portal. */
export async function noticeCustomerAboutRequest(input: { tenantId: string; requestId: string; event: string; reason: string }) {
  const { tenantId, requestId, event, reason } = input;
  await safely(tenantId, async () => {
    const request = await getDb().serviceRequest.findFirst({
      where: { id: requestId, tenantId },
      select: { reference: true, customerAccountId: true },
    });
    if (!request) return;
    await noticeCustomer({
      tenantId,
      customerAccountId: request.customerAccountId,
      kind: `request.${event}`,
      title: event === "rejected" ? `Solicitud ${request.reference} rechazada` : `Solicitud ${request.reference}: necesitamos información`,
      body: reason,
    });
  });
}
