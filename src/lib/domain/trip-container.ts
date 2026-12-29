/**
 * Del texto que ya se escribió en la solicitud (o en «Nuevo viaje») a los campos del expediente de contenedor. PURO.
 * No inventa datos: lo que no se reconoce queda como «otro» o «especial» y el texto original va en las notas.
 */
import type { ContainerFill, ContainerOperationType, ContainerSize, ContainerType } from "@/generated/prisma";

export type CargoContainer = {
  containerNumber: string | null;
  size: ContainerSize;
  type: ContainerType;
  fill: ContainerFill;
  operationType: ContainerOperationType;
  shippingLine: string | null;
  terminal: string | null;
  sealNumber: string | null;
  booking: string | null;
  notes: string | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Sin tildes y en minúsculas, para reconocer «Tránsito», «FRÍO», etc. */
function plain(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function containerSize(size: string | null): ContainerSize {
  const digits = size?.match(/45|40|20/)?.[0];
  return digits === "45" ? "S45" : digits === "40" ? "S40" : digits === "20" ? "S20" : "OTRO";
}

function containerType(type: string | null, size: string | null): ContainerType {
  const value = plain(`${type ?? ""} ${size ?? ""}`);
  if (/reef|refrig|frio|\d ?rf\b/.test(value)) return "REFRIGERADO";
  if (/open/.test(value)) return "OPEN_TOP";
  if (/flat|plataforma/.test(value)) return "FLAT_RACK";
  if (/tank|tanque|cisterna/.test(value)) return "TANQUE";
  const written = plain(type ?? "");
  return !written || /dry|seco|high|hc|standard|estandar|\bgp\b|\bdc\b|\bdv\b/.test(written) ? "SECO" : "ESPECIAL";
}

function operationType(serviceName: string): ContainerOperationType | null {
  const name = plain(serviceName);
  if (/reexport/.test(name)) return "REEXPORTACION";
  if (/import/.test(name)) return "IMPORTACION";
  if (/export/.test(name)) return "EXPORTACION";
  if (/transito|trasbordo/.test(name)) return "TRANSITO";
  return null;
}

/** `null` cuando la solicitud no trae ningún dato de contenedor. */
export function containerFromCargo(cargoDetails: unknown, serviceName: string): CargoContainer | null {
  const raw = record(record(cargoDetails)?.container);
  if (!raw) return null;
  const number = text(raw.number);
  const size = text(raw.size);
  const type = text(raw.type);
  const shippingLine = text(raw.shippingLine);
  const terminal = text(raw.terminal);
  const sealNumber = text(raw.sealNumber);
  const booking = text(raw.bookingReference);
  const loadStatus = text(raw.loadStatus);
  const emptyReturn = raw.emptyReturnRequired === true;
  if (![number, size, type, shippingLine, terminal, sealNumber, booking, loadStatus].some(Boolean) && !emptyReturn) {
    return null;
  }
  const operation = operationType(serviceName);
  const written = [size && `tamaño «${size}»`, type && `tipo «${type}»`].filter(Boolean).join(", ");
  const notes = [
    "Creado con los datos del viaje.",
    written && `Escrito en la solicitud: ${written}.`,
    emptyReturn && "Requiere devolver el contenedor vacío.",
    !operation && "Revise el tipo de operación.",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    containerNumber: number,
    size: containerSize(size),
    type: containerType(type, size),
    fill: loadStatus === "EMPTY" ? "VACIO" : "LLENO",
    operationType: operation ?? "MOVIMIENTO_NACIONAL",
    shippingLine,
    terminal,
    sealNumber,
    booking,
    notes,
  };
}
