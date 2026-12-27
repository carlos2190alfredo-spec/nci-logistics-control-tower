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

/** La base no tiene un estado «anulado»: un cargo anulado queda cerrado en cero, con el motivo en las observaciones. */
export const VOIDED_CHARGE_PREFIX = "Anulado: ";

export function isVoidedCharge(charge: { status: string; actualAmount: unknown; notes: string | null }): boolean {
  return (
    charge.status === "CERRADO" &&
    charge.actualAmount !== null &&
    Number(charge.actualAmount) === 0 &&
    (charge.notes?.startsWith(VOIDED_CHARGE_PREFIX) ?? false)
  );
}
