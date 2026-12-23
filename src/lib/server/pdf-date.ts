import { formatDate } from "@/lib/utils";

/** Fecha y hora de la empresa para un PDF: los espacios especiales de `Intl` no existen en la fuente estándar. */
export function pdfDate(date: Date) {
  return formatDate(date).replace(/\s/g, " ");
}
