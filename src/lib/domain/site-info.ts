import { cargoContact } from "@/lib/domain/cargo-summary";

/**
 * Lo que el conductor necesita del sitio de SU viaje: contacto e instrucciones (ADR-082). Sale de la solicitud del
 * viaje y de sus paradas. Las notas internas del equipo no entran aquí.
 */
export type SiteEntry = { label: string; contactName: string | null; contactPhone: string | null; instructions: string | null };

type SiteRequest = { cargoDetails: unknown; customerNotes: string | null };
type SiteStop = { label: string | null; addressText: string; contactName: string | null; contactPhone: string | null; instructions: string | null };

const clean = (value: string | null | undefined) => value?.trim() || null;

const hasSomething = (entry: SiteEntry) => Boolean(entry.contactName || entry.contactPhone || entry.instructions);

export function tripSiteEntries(request: SiteRequest | null, stops: readonly SiteStop[] = []): SiteEntry[] {
  const { name, phone } = cargoContact(request?.cargoDetails);
  const general: SiteEntry = { label: "Servicio", contactName: name, contactPhone: phone, instructions: clean(request?.customerNotes) };
  const perStop = stops.map((stop) => ({
    label: clean(stop.label) ?? stop.addressText,
    contactName: clean(stop.contactName),
    contactPhone: clean(stop.contactPhone),
    instructions: clean(stop.instructions),
  }));
  return [general, ...perStop].filter(hasSomething);
}

/** Enlace para llamar; `null` si el texto no parece un teléfono. */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15 || /[a-z]/i.test(phone)) return null;
  return `tel:${phone.trim().startsWith("+") ? "+" : ""}${digits}`;
}
