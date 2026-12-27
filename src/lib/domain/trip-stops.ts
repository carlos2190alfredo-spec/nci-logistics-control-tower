import { z } from "zod";

/** Paradas de ruta de un viaje: lo que define operaciones y ve el conductor. */
export const TRIP_STOP_TYPES = ["START", "PICKUP", "DELIVERY", "RETURN", "OTHER"] as const;
export type TripStopTypeValue = (typeof TRIP_STOP_TYPES)[number];

export const TRIP_STOP_TYPE_LABEL: Record<TripStopTypeValue, string> = {
  START: "Salida",
  PICKUP: "Recogida",
  DELIVERY: "Entrega",
  RETURN: "Devolución",
  OTHER: "Otra parada",
};

export const MAX_TRIP_STOPS = 20;
export const TRIP_STOP_LIMITS = { address: 200, label: 80, contactName: 80, contactPhone: 40, instructions: 500 } as const;

const optional = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label}: máximo ${max} caracteres.`)
    .nullish()
    .transform((value) => value || null);

const stopSchema = z.object({
  /** Parada que ya existía: conserva sus coordenadas y horarios, que la pantalla no edita. */
  id: z.string().optional(),
  type: z.enum(TRIP_STOP_TYPES, { error: "elija el tipo de parada." }),
  addressText: z
    .string({ error: "escriba la dirección." })
    .trim()
    .min(1, "escriba la dirección.")
    .max(TRIP_STOP_LIMITS.address, `la dirección admite máximo ${TRIP_STOP_LIMITS.address} caracteres.`),
  label: optional("Nombre", TRIP_STOP_LIMITS.label),
  contactName: optional("Contacto", TRIP_STOP_LIMITS.contactName),
  contactPhone: optional("Teléfono", TRIP_STOP_LIMITS.contactPhone),
  instructions: optional("Instrucciones", TRIP_STOP_LIMITS.instructions),
});
export type TripStopValues = z.output<typeof stopSchema>;

/** La lista completa llega como JSON; el orden de la lista es el orden de las paradas. Vacía = quitar todas. */
export function parseTripStops(raw: unknown): { ok: true; stops: TripStopValues[] } | { ok: false; message: string } {
  const unreadable = { ok: false as const, message: "No se pudo leer la lista de paradas. Recargue la página." };
  if (typeof raw !== "string") return unreadable;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return unreadable;
  }
  if (!Array.isArray(data)) return unreadable;
  if (data.length > MAX_TRIP_STOPS) return { ok: false, message: `Un viaje admite máximo ${MAX_TRIP_STOPS} paradas.` };
  const stops: TripStopValues[] = [];
  for (const [index, item] of data.entries()) {
    const parsed = stopSchema.safeParse(item);
    if (!parsed.success) return { ok: false, message: `Parada ${index + 1}: ${parsed.error.issues[0]?.message ?? "revise los datos."}` };
    stops.push(parsed.data);
  }
  return { ok: true, stops };
}
