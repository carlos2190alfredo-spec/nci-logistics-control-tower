/**
 * Correos al cliente y al conductor, apagados por defecto en cada empresa (Ajustes).
 *
 * Se llama DESPUÉS de confirmar la transacción y solo si el cambio ocurrió de verdad. Nunca lanza: un aviso que no
 * sale no puede deshacer ni romper la acción. El envío, el registro y la función de plan «notifications» son los de
 * `sendLocalNotification`. Nunca lleva notas internas ni hora estimada de llegada (ADR-058).
 *
 * Los destinatarios salen de datos de la misma empresa. Archivo SIN "use server": no es un endpoint.
 */
import { readEmailPrefs, type EmailPrefs } from "@/lib/domain/party-mail";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { getDb } from "@/lib/server/db";
import { noticeCustomerAboutRequest, noticeCustomerAboutTrip, noticeDriverAboutTrip } from "@/lib/server/event-notices";
import { partyNoticeEmail } from "@/lib/server/email-templates";
import { logger } from "@/lib/server/logger";
import { formatDate, sentence } from "@/lib/utils";

export type CustomerTripEvent = "confirmed" | "rescheduled" | "cancelled" | "delivered";
export type CustomerRequestEvent = "rejected" | "info_requested";
export type DriverTripEvent = "assigned" | "rescheduled" | "removed" | "cancelled" | "evidence_rejected";

type Notice = { headline: string; paragraphs: string[] };
type TripFacts = { reference: string; origin: string; destination: string; scheduledAt: Date };

const route = (trip: TripFacts) => `${trip.origin} → ${trip.destination}`;

const CUSTOMER_TRIP: Record<CustomerTripEvent, (trip: TripFacts) => Notice> = {
  confirmed: (trip) => ({
    headline: `Servicio confirmado ${trip.reference}`,
    paragraphs: [`Su solicitud fue confirmada: ${route(trip)}.`, sentence(`Fecha programada: ${formatDate(trip.scheduledAt)}`)],
  }),
  rescheduled: (trip) => ({
    headline: `${trip.reference}: servicio reprogramado`,
    paragraphs: [sentence(`Su servicio ${route(trip)} fue reprogramado para el ${formatDate(trip.scheduledAt)}`)],
  }),
  cancelled: (trip) => ({
    headline: `${trip.reference}: servicio cancelado`,
    paragraphs: [`Su servicio ${route(trip)} fue cancelado por operaciones.`],
  }),
  delivered: (trip) => ({
    headline: `${trip.reference}: comprobante de entrega disponible`,
    paragraphs: [
      `La entrega de ${route(trip)} fue revisada y aprobada.`,
      "El comprobante de entrega ya está disponible: consúltelo en el portal de clientes o pídalo a su transportista.",
    ],
  }),
};

const DRIVER_TRIP: Record<DriverTripEvent, (trip: TripFacts) => Notice> = {
  assigned: (trip) => ({
    headline: `Viaje asignado ${trip.reference}`,
    paragraphs: [
      `Se le asignó el viaje ${route(trip)}.`,
      sentence(`Fecha programada: ${formatDate(trip.scheduledAt)}`),
      "Revise los detalles en la aplicación del conductor.",
    ],
  }),
  rescheduled: (trip) => ({
    headline: `${trip.reference}: viaje reprogramado`,
    paragraphs: [sentence(`El viaje ${route(trip)} se reprogramó para el ${formatDate(trip.scheduledAt)}`)],
  }),
  removed: (trip) => ({
    headline: `${trip.reference}: ya no tiene este viaje`,
    paragraphs: [`El viaje ${trip.reference} ya no está asignado a usted.`],
  }),
  cancelled: (trip) => ({
    headline: `${trip.reference}: viaje cancelado`,
    paragraphs: [`El viaje ${route(trip)} fue cancelado. Consulte con operaciones antes de continuar.`],
  }),
  // El motivo no viaja por correo: puede nombrar personas; se lee en la aplicación.
  evidence_rejected: (trip) => ({
    headline: `${trip.reference}: evidencia rechazada`,
    paragraphs: [
      `Operaciones rechazó la evidencia de entrega del viaje ${route(trip)}.`,
      "Abra la aplicación del conductor para ver el motivo y capturarla de nuevo.",
    ],
  }),
};

const TRIP_SELECT = {
  reference: true,
  origin: true,
  destination: true,
  scheduledAt: true,
  customerAccountId: true,
  driverId: true,
  serviceRequest: { select: { createdById: true } },
  tenant: { select: { name: true } },
} as const;

async function safely(tenantId: string, enabled: keyof EmailPrefs, run: () => Promise<void>): Promise<void> {
  try {
    const settings = await getDb().tenantSettings.findUnique({ where: { tenantId }, select: { notificationPrefs: true } });
    if (!readEmailPrefs(settings?.notificationPrefs)[enabled]) return;
    await run();
  } catch (error) {
    logger.error("party_mail.failed", {
      service: "notifications",
      tenantId,
      outcome: "FAILED",
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "error",
    });
  }
}

/** Un correo por dirección; sin ninguna queda una fila «no enviado» con el motivo. */
async function deliver(input: {
  tenantId: string;
  tenantName: string;
  customerAccountId: string | null;
  addresses: (string | null | undefined)[];
  notice: Notice;
  noRecipientMessage: string;
  /** Interruptor que autorizó el envío: el reintento vuelve a mirarlo. */
  pref: keyof EmailPrefs;
}) {
  const content = partyNoticeEmail({ tenantName: input.tenantName, ...input.notice });
  const unique = new Map<string, string>();
  for (const address of input.addresses) {
    const clean = address?.trim();
    if (clean) unique.set(clean.toLowerCase(), clean);
  }
  for (const recipient of unique.size ? unique.values() : [""]) {
    await sendLocalNotification({
      tenantId: input.tenantId,
      customerAccountId: input.customerAccountId,
      channel: "EMAIL",
      recipient,
      subject: content.subject,
      body: content.text,
      html: content.html,
      noRecipientMessage: input.noRecipientMessage,
      metadata: { emailPref: input.pref },
    });
  }
}

/** Correo de contacto del cliente y, si la solicitud la hizo un usuario de su portal, ese usuario. */
async function customerAddresses(tenantId: string, customerAccountId: string, requesterId: string | null | undefined) {
  const db = getDb();
  const account = await db.customerAccount.findFirst({
    where: { id: customerAccountId, tenantId },
    select: { contactEmail: true },
  });
  // La membresía (de esta empresa y este cliente) descarta las solicitudes que anotó operaciones.
  const requester = requesterId
    ? await db.customerMembership.findFirst({
        where: { tenantId, customerAccountId, userId: requesterId, active: true, user: { active: true } },
        select: { user: { select: { email: true } } },
      })
    : null;
  return [account?.contactEmail, requester?.user.email];
}

const NO_CUSTOMER_ADDRESS = "El cliente no tiene correo de contacto ni un usuario del portal para este aviso.";

export async function mailCustomerAboutTrip(input: { tenantId: string; tripId: string; event: CustomerTripEvent }) {
  const { tenantId, tripId, event } = input;
  // El aviso dentro de la plataforma no depende del interruptor del correo (aquí y en las dos funciones siguientes).
  await noticeCustomerAboutTrip(input);
  await safely(tenantId, "emailCustomers", async () => {
    const trip = await getDb().trip.findFirst({ where: { id: tripId, tenantId }, select: TRIP_SELECT });
    if (!trip) return;
    await deliver({
      pref: "emailCustomers",
      tenantId,
      tenantName: trip.tenant.name,
      customerAccountId: trip.customerAccountId,
      addresses: await customerAddresses(tenantId, trip.customerAccountId, trip.serviceRequest?.createdById),
      notice: CUSTOMER_TRIP[event](trip),
      noRecipientMessage: NO_CUSTOMER_ADDRESS,
    });
  });
}

/** `reason` es el texto que el cliente ya ve en su portal (motivo del rechazo o pregunta de operaciones). */
export async function mailCustomerAboutRequest(input: {
  tenantId: string;
  requestId: string;
  event: CustomerRequestEvent;
  reason: string;
}) {
  const { tenantId, requestId, event, reason } = input;
  await noticeCustomerAboutRequest(input);
  await safely(tenantId, "emailCustomers", async () => {
    const request = await getDb().serviceRequest.findFirst({
      where: { id: requestId, tenantId },
      select: { reference: true, customerAccountId: true, createdById: true, tenant: { select: { name: true } } },
    });
    if (!request) return;
    await deliver({
      pref: "emailCustomers",
      tenantId,
      tenantName: request.tenant.name,
      customerAccountId: request.customerAccountId,
      addresses: await customerAddresses(tenantId, request.customerAccountId, request.createdById),
      notice:
        event === "rejected"
          ? { headline: `Solicitud ${request.reference} rechazada`, paragraphs: [`Motivo: ${reason}`] }
          : {
              headline: `Solicitud ${request.reference}: necesitamos información`,
              paragraphs: [reason, "Responda desde el portal de clientes o contacte a su transportista."],
            },
      noRecipientMessage: NO_CUSTOMER_ADDRESS,
    });
  });
}

/** Sin `driverId` se avisa al conductor que tiene el viaje. Solo a un usuario activo y con acceso a esta empresa. */
export async function mailDriverAboutTrip(input: { tenantId: string; tripId: string; driverId?: string; event: DriverTripEvent }) {
  const { tenantId, tripId, event } = input;
  await noticeDriverAboutTrip(input);
  await safely(tenantId, "emailDrivers", async () => {
    const db = getDb();
    const trip = await db.trip.findFirst({ where: { id: tripId, tenantId }, select: TRIP_SELECT });
    const driverId = input.driverId ?? trip?.driverId;
    if (!trip || !driverId) return;
    const driver = await db.driver.findFirst({ where: { id: driverId, tenantId }, select: { userId: true } });
    if (!driver) return;
    const member = driver.userId
      ? await db.tenantMembership.findFirst({
          where: { tenantId, userId: driver.userId, active: true, user: { active: true } },
          select: { user: { select: { email: true } } },
        })
      : null;
    await deliver({
      pref: "emailDrivers",
      tenantId,
      tenantName: trip.tenant.name,
      // Aviso al conductor: nunca se asocia al cliente.
      customerAccountId: null,
      addresses: [member?.user.email],
      notice: DRIVER_TRIP[event](trip),
      noRecipientMessage: "El conductor no tiene un usuario activo con correo.",
    });
  });
}
