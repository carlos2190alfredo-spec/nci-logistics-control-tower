import { sendLocalNotification } from "@/lib/providers/notifications";

/**
 * Aviso a operaciones de un mensaje por revisar (ADR-077). No lleva el texto: todavía no lo ha leído nadie.
 * Sin "use server": lo llaman las tres vías, después de guardar la incidencia.
 */
export async function notifyCustomerMessageToReview(input: { tenantId: string; customerAccountId: string | null; tripReference: string }) {
  await sendLocalNotification({
    tenantId: input.tenantId,
    customerAccountId: input.customerAccountId,
    channel: "PORTAL",
    recipient: "operations",
    subject: `Mensaje para el cliente por revisar ${input.tripReference}`,
    body: "El conductor escribió un mensaje para el cliente. Revíselo en Incidencias: el cliente no lo ve hasta que se publique.",
  });
}
