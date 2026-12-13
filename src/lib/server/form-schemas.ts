import { z } from "zod";

/**
 * Campos de los formularios que validan con `parseForm` (ADR-065): cada uno dice en español qué falta
 * y con qué límite, para pintarlo junto al control. `parseForm` entrega `undefined` cuando llega vacío.
 *
 * Archivo SIN "use server": un módulo "use server" solo puede exportar funciones async.
 */

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `label` incluye el artículo: "el nombre", "la justificación". */
export function requiredText(label: string, min: number, max: number) {
  return z
    .string({ error: `Escriba ${label}.` })
    .trim()
    .min(min, min > 1 ? `Escriba ${label} (mínimo ${min} caracteres).` : `Escriba ${label}.`)
    .max(max, `${capitalize(label)}: máximo ${max} caracteres.`);
}

export function optionalText(label: string, max: number) {
  return z.string().trim().max(max, `${capitalize(label)}: máximo ${max} caracteres.`).optional();
}

export function choice<const T extends readonly [string, ...string[]]>(values: T, label: string) {
  return z.enum(values, { error: `Seleccione ${label}.` });
}

export function requiredEmail(label: string, max: number) {
  return requiredText(label, 1, max).pipe(z.string().email(`Revise ${label}: no parece un correo.`));
}
