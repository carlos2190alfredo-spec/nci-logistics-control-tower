/**
 * Puerta de `pnpm security:audit` (ADR-060).
 *
 * Falla si `pnpm audit --prod` informa algo HIGH o CRITICAL que no esté en la lista de excepciones, o si una
 * excepción venció. La decisión es pura (se prueba en `audit-gate.test.ts`); `scripts/audit-gate.ts` solo hace la E/S.
 * Cada excepción lleva el motivo por el que no es alcanzable y una fecha de revisión: caduca sola.
 */

export type AuditAdvisory = {
  github_advisory_id?: string;
  severity?: string;
  module_name?: string;
  title?: string;
};

export type AuditException = { id: string; reason: string; expires: string };

export type AuditGateResult = {
  ok: boolean;
  blocking: { id: string; severity: string; module: string; title: string }[];
  expired: AuditException[];
  accepted: { id: string; module: string }[];
};

const BLOCKING_SEVERITIES = new Set(["high", "critical"]);

export function evaluateAuditGate(
  advisories: Record<string, AuditAdvisory>,
  exceptions: AuditException[],
  now: Date,
): AuditGateResult {
  const byId = new Map(exceptions.map((e) => [e.id, e]));
  const blocking: AuditGateResult["blocking"] = [];
  const accepted: AuditGateResult["accepted"] = [];
  const expiredIds = new Set<string>();

  for (const advisory of Object.values(advisories)) {
    const severity = String(advisory.severity ?? "").toLowerCase();
    if (!BLOCKING_SEVERITIES.has(severity)) continue;
    const id = advisory.github_advisory_id ?? "SIN-ID";
    const exception = byId.get(id);
    const valid =
      exception &&
      Number.isFinite(Date.parse(exception.expires)) &&
      Date.parse(exception.expires) >= now.getTime();
    if (valid) {
      accepted.push({ id, module: advisory.module_name ?? "?" });
    } else {
      if (exception) expiredIds.add(id);
      blocking.push({
        id,
        severity,
        module: advisory.module_name ?? "?",
        title: advisory.title ?? "",
      });
    }
  }
  const expired = [...expiredIds].map((id) => byId.get(id)!);
  return { ok: blocking.length === 0, blocking, expired, accepted };
}
