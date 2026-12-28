/**
 * Reglas de documentos que define cada empresa (ADR-086): «cada conductor, vehículo o equipo debe tener vigente un
 * documento de tal tipo». PURO: sin base de datos. La herramienta no trae requisitos legales: solo compara.
 */
import type { ComplianceDocStatus, ComplianceSeverity } from "@/generated/prisma";
import { computeExpiry, daysBetween, reconcileStatus } from "@/lib/compliance/expiry";
import type { ComplianceLight } from "@/lib/ui/compliance";

export const RULE_ENTITY_TYPES = ["CONDUCTOR", "VEHICULO", "EQUIPO"] as const;
export type RuleEntityType = (typeof RULE_ENTITY_TYPES)[number];

export type DocumentRule = {
  id: string;
  name: string;
  entityType: string | null;
  documentType: string | null;
  severity: ComplianceSeverity;
  blocks: boolean;
  active: boolean;
  effectiveFrom: Date | null;
};

export type AppliedRule = DocumentRule & { entityType: RuleEntityType; documentType: string };

/** Una unidad de la flota. Los documentos de un vehículo pueden estar registrados con su código o con su placa. */
export type RuleUnit = { entityType: RuleEntityType; code: string; plate?: string };

export type RuleDocument = {
  entityType: string;
  entityId: string;
  documentType: string;
  status: ComplianceDocStatus;
  expiresAt: Date | null;
  alertDaysBefore: number[];
};

export type MissingReason = "SIN_REGISTRO" | "SIN_VERIFICAR" | "NO_VIGENTE";

export type MissingDocument = { rule: AppliedRule; unit: RuleUnit; reason: MissingReason };

export const missingReasonLabel: Record<MissingReason, string> = {
  SIN_REGISTRO: "Sin registrar",
  SIN_VERIFICAR: "Registrado sin verificar",
  NO_VIGENTE: "No vigente",
};

const UNIT_NOUN: Record<RuleEntityType, string> = { CONDUCTOR: "conductor", VEHICULO: "vehículo", EQUIPO: "equipo" };

const SEVERITY_ORDER: ComplianceSeverity[] = ["CRITICA", "ALTA", "MEDIA", "BAJA", "INFO"];

const norm = (value: string) => value.trim().toLowerCase();

/** ¿La regla vale hoy? Activa, completa y ya llegó su día de «vigente desde» (hora de Panamá). */
export function ruleApplies(rule: DocumentRule, now: Date): rule is AppliedRule {
  return (
    rule.active &&
    (RULE_ENTITY_TYPES as readonly string[]).includes(rule.entityType ?? "") &&
    Boolean(rule.documentType?.trim()) &&
    (!rule.effectiveFrom || daysBetween(now, rule.effectiveFrom) <= 0)
  );
}

/**
 * Qué unidades no tienen un documento vigente del tipo que pide cada regla. Vigente es verificado y sin vencer: uno
 * sin verificar todavía no cuenta.
 */
export function findMissingDocuments(
  rules: DocumentRule[],
  units: RuleUnit[],
  documents: RuleDocument[],
  now: Date,
): MissingDocument[] {
  const key = (entityType: string, entityId: string, documentType: string) =>
    JSON.stringify([entityType, norm(entityId), norm(documentType)]);
  const byKey = new Map<string, ComplianceDocStatus[]>();
  for (const doc of documents) {
    const { derived } = computeExpiry({ expiresAt: doc.expiresAt, alertDaysBefore: doc.alertDaysBefore, now });
    const id = key(doc.entityType, doc.entityId, doc.documentType);
    byKey.set(id, [...(byKey.get(id) ?? []), reconcileStatus(doc.status, derived)]);
  }

  const missing: MissingDocument[] = [];
  for (const rule of rules) {
    if (!ruleApplies(rule, now)) continue;
    for (const unit of units) {
      if (unit.entityType !== rule.entityType) continue;
      const ids = [unit.code, unit.plate].filter((id): id is string => Boolean(id));
      const statuses = [...new Set(ids.map(norm))].flatMap((id) => byKey.get(key(unit.entityType, id, rule.documentType)) ?? []);
      if (statuses.some((status) => status === "VIGENTE" || status === "PROXIMO_A_VENCER")) continue;
      const reason: MissingReason = !statuses.length
        ? "SIN_REGISTRO"
        : statuses.some((status) => status === "PENDIENTE" || status === "EN_REVISION")
          ? "SIN_VERIFICAR"
          : "NO_VIGENTE";
      missing.push({ rule, unit, reason });
    }
  }
  return missing.sort(
    (a, b) =>
      Number(b.rule.blocks) - Number(a.rule.blocks) ||
      SEVERITY_ORDER.indexOf(a.rule.severity) - SEVERITY_ORDER.indexOf(b.rule.severity) ||
      a.unit.code.localeCompare(b.unit.code, "es") ||
      a.rule.name.localeCompare(b.rule.name, "es"),
  );
}

/** «Licencia (conductor DR-001)», sin repetir cuando dos reglas piden lo mismo. */
export function missingNames(missing: MissingDocument[]): string {
  return [...new Set(missing.map(({ rule, unit }) => `${rule.documentType} (${UNIT_NOUN[unit.entityType]} ${unit.code})`))].join(", ");
}

/** El semáforo de los documentos registrados, teniendo en cuenta también los que faltan. */
export function lightWithMissing(light: ComplianceLight, missing: MissingDocument[]): ComplianceLight {
  if (missing.some(({ rule }) => rule.blocks)) return "ROJO";
  return missing.length && light === "VERDE" ? "AMARILLO" : light;
}
