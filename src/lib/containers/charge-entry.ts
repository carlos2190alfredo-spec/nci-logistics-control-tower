import type { ContainerChargeType, FinancialCategory, FinancialEntryKind } from "@/generated/prisma";

/** Quién carga con un cargo de contenedor: se le cobra al cliente o lo paga la empresa. */
export const CHARGE_SIDES = ["COBRO", "PAGO"] as const;
export type ChargeSide = (typeof CHARGE_SIDES)[number];

/** [categoría si se cobra, categoría si se paga] de cada tipo de cargo (FIN-05). */
const CATEGORIES: Record<ContainerChargeType, [FinancialCategory, FinancialCategory]> = {
  DEMURRAGE: ["DEMURRAGE_FACTURABLE", "DEMURRAGE_COSTO"],
  DETENTION: ["DETENTION_FACTURABLE", "DETENTION_COSTO"],
  ALMACENAJE_PORTUARIO: ["REEMBOLSABLE", "ALMACENAJE"],
  ESPERA: ["ESPERA_FACTURABLE", "ESPERA_COSTO"],
  STANDBY: ["ESPERA_FACTURABLE", "ESPERA_COSTO"],
  RETENCION: ["RECARGO", "RETENCION"],
  MANIOBRAS: ["SERVICIO_ADICIONAL", "CARGOS_TERMINAL"],
  REENTREGA: ["RECARGO", "REENTREGA"],
  SOBRECOSTO: ["RECARGO", "OTRO"],
  REPROGRAMACION: ["RECARGO", "OTRO"],
  TERCEROS: ["REEMBOLSABLE", "OTRO"],
};

export function chargeEntry(type: ContainerChargeType, side: ChargeSide): { kind: FinancialEntryKind; category: FinancialCategory } {
  const [income, cost] = CATEGORIES[type];
  return side === "COBRO" ? { kind: "INGRESO", category: income } : { kind: "COSTO", category: cost };
}

/** El motivo de una disputa y cómo se resolvió se anotan al inicio de las observaciones, con estos prefijos. */
export const DISPUTED_CHARGE_PREFIX = "En disputa: ";
export const RESOLVED_DISPUTE_PREFIX = "Disputa resuelta: ";

/** El motivo de la anulación se guarda al inicio de las observaciones, con este prefijo. */
export const VOIDED_CHARGE_PREFIX = "Anulado: ";

/** Un cargo anulado nunca se cobra, ni se cierra, ni se vuelve a anular (ADR-086). */
export function isVoidedCharge(charge: { status: string }): boolean {
  return charge.status === "ANULADO";
}
