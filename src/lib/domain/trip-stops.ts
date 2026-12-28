import { z } from "zod";
import { MAX_MAP_LOCATION_LENGTH, parseMapLocation } from "@/lib/domain/map-location";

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
  /** Parada que ya existía: conserva sus horarios, que la pantalla no edita. */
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
  /** Lo pegado en «Ubicación exacta». Ausente: no se toca; vacío: se quita. */
  location: z.string().trim().max(MAX_MAP_LOCATION_LENGTH, "el enlace de ubicación es demasiado largo.").optional(),
});
export type TripStopValues = z.output<typeof stopSchema> & {
  /** `location` ya interpretada: `undefined` si no vino, `null` si vino vacía. */
  point?: { latitude: number; longitude: number } | null;
};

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
    const { location } = parsed.data;
    const found = location ? parseMapLocation(location) : null;
    if (found && !found.ok) return { ok: false, message: `Parada ${index + 1}: ${found.message}` };
    const point = found ? { latitude: found.latitude, longitude: found.longitude } : null;
    stops.push({ ...parsed.data, point: location === undefined ? undefined : point });
  }
  return { ok: true, stops };
}
