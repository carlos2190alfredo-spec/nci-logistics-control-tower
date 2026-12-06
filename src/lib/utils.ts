import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Fecha y hora de Panamá, siempre con el día primero y el mes en letras: "13 nov 2026, 4:18 a. m.".
 * No usa `dateStyle: "medium"`: con `es-PA` el ICU de Node lo escribe mes/día ("11/13/2026"), que en una lista
 * operativa se confunde con día/mes.
 */
export function formatDate(date: Date | string | null | undefined) {
  if (!date) return "Sin fecha";
  return new Intl.DateTimeFormat("es-PA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Panama",
  }).format(new Date(date));
}

/** Solo el día, en hora de Panamá: "13 nov 2026". Para marcas de tiempo (creado, último ingreso), no para fechas de calendario. */
export function formatDay(date: Date | string | null | undefined) {
  if (!date) return "Sin fecha";
  return new Intl.DateTimeFormat("es-PA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "America/Panama",
  }).format(new Date(date));
}

/** Formato corto para listas densas: "9 jul, 14:32". */
export function formatDateShort(date: Date | string | null | undefined) {
  if (!date) return "Sin fecha";
  return new Intl.DateTimeFormat("es-PA", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Panama",
  }).format(new Date(date));
}

/**
 * Fecha de calendario sin hora ("4 dic 2026"), para campos tipo `<input type="date">` que se guardan a medianoche
 * UTC: se muestra en UTC para no retroceder un día por la zona de Panamá.
 */
export function formatCalendarDate(date: Date | string | null | undefined) {
  if (!date) return "Sin fecha";
  return new Intl.DateTimeFormat("es-PA", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(date));
}

/** Solo hora, para hitos dentro de un mismo día: "14:32". */
export function formatTime(date: Date | string | null | undefined) {
  if (!date) return "";
  return new Intl.DateTimeFormat("es-PA", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Panama",
  }).format(new Date(date));
}
