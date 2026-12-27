import { getDb } from "@/lib/server/db";
import { isModuleEnabled } from "@/lib/server/modules";
import {
  RULE_ENTITY_TYPES,
  findMissingDocuments,
  ruleApplies,
  type AppliedRule,
  type MissingDocument,
  type RuleEntityType,
  type RuleUnit,
} from "@/lib/compliance/rules";

/** Reglas de documentos de la empresa (ADR-086). El tenant llega siempre verificado por el servidor. */

/** Reglas que valen ahora. Con Cumplimiento apagado o fuera del plan no avisan ni bloquean. */
export async function getRulesInForce(tenantId: string, now: Date): Promise<AppliedRule[]> {
  const rules = await getDb().complianceRule.findMany({
    where: { tenantId, active: true, entityType: { in: [...RULE_ENTITY_TYPES] }, documentType: { not: null } },
  });
  const inForce = rules.filter((rule) => ruleApplies(rule, now));
  if (!inForce.length || !(await isModuleEnabled(tenantId, "compliance"))) return [];
  return inForce as AppliedRule[];
}

export async function findMissingForUnits(
  tenantId: string,
  rules: AppliedRule[],
  units: RuleUnit[],
  now: Date,
): Promise<MissingDocument[]> {
  if (!rules.length || !units.length) return [];
  const documents = await getDb().complianceDocument.findMany({
    where: { tenantId, entityType: { in: [...new Set(rules.map((rule) => rule.entityType))] } },
    select: { entityType: true, entityId: true, documentType: true, status: true, expiresAt: true, alertDaysBefore: true },
  });
  return findMissingDocuments(rules, units, documents, now);
}

/** Todo lo que falta hoy en las unidades activas de la empresa. */
export async function getMissingDocuments(tenantId: string, now: Date = new Date()): Promise<MissingDocument[]> {
  const rules = await getRulesInForce(tenantId, now);
  if (!rules.length) return [];
  const db = getDb();
  const wanted = (type: RuleEntityType) => rules.some((rule) => rule.entityType === type);
  const where = { tenantId, status: { not: "INACTIVE" } };
  const [drivers, vehicles, equipment] = await Promise.all([
    wanted("CONDUCTOR") ? db.driver.findMany({ where, select: { code: true } }) : [],
    wanted("VEHICULO") ? db.vehicle.findMany({ where, select: { code: true, plate: true } }) : [],
    wanted("EQUIPO") ? db.equipment.findMany({ where, select: { code: true } }) : [],
  ]);
  const units: RuleUnit[] = [
    ...drivers.map((unit) => ({ entityType: "CONDUCTOR" as const, code: unit.code })),
    ...vehicles.map((unit) => ({ entityType: "VEHICULO" as const, code: unit.code, plate: unit.plate })),
    ...equipment.map((unit) => ({ entityType: "EQUIPO" as const, code: unit.code })),
  ];
  return findMissingForUnits(tenantId, rules, units, now);
}
