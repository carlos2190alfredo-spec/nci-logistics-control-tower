/** Las columnas id son `uuid`: un valor con otra forma hace fallar la consulta en lugar de no encontrar nada (CR-06). */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** UUID que ningún registro usa (todos son v4). */
export const NO_RECORD_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Id recibido de un formulario o de un enlace. Uno mal formado se convierte en `NO_RECORD_ID`, así recorre el
 * mismo camino que uno inexistente o de otra empresa y recibe el mismo mensaje (CR-06, ADR-069). No autoriza
 * nada: la consulta que lo use debe seguir filtrando por la empresa verificada en el servidor.
 */
export function toRecordId(value: unknown): string {
  return typeof value === "string" && isUuid(value) ? value : NO_RECORD_ID;
}
