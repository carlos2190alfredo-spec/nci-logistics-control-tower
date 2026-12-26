import { describe, expect, it } from "vitest";
import type { TenantRole, TripStatus } from "@/generated/prisma";
import { canFollowUpIncidents, canReportIncidents, canReviewCustomerMessage } from "@/lib/domain/incident-followup";
import { canTransition, transitionRequiresReason, tripTransitions } from "@/lib/domain/state-machine";
import { SYNC_ACTION_REGISTRY } from "@/lib/server/sync-actions/registry";

/**
 * AUTZ-07: foto de quién puede hacer cada cambio de estado y cada acción de dominio.
 * O propietario, A administrador, M operaciones, D despacho, S seguridad, R conductor.
 */
const ROLES: Record<string, TenantRole> = {
  O: "TENANT_OWNER",
  A: "TENANT_ADMIN",
  M: "OPERATIONS_MANAGER",
  D: "DISPATCHER",
  S: "SAFETY_MANAGER",
  R: "DRIVER",
};
const who = (allowed: (role: TenantRole) => boolean) =>
  Object.keys(ROLES)
    .filter((code) => allowed(ROLES[code]!))
    .join("");

const TRANSITIONS: [string, string, boolean][] = [
  ["REQUESTED>UNDER_REVIEW", "OMD", false],
  ["UNDER_REVIEW>CONFIRMED", "OMD", false],
  ["CONFIRMED>SCHEDULED", "OD", false],
  ["ASSIGNED>DRIVER_CONFIRMED", "ODR", false],
  ["DRIVER_CONFIRMED>EN_ROUTE_TO_ORIGIN", "ODR", false],
  ["EN_ROUTE_TO_ORIGIN>ARRIVED_AT_ORIGIN", "ODR", false],
  ["ARRIVED_AT_ORIGIN>WAITING_AT_ORIGIN", "ODR", false],
  ["ARRIVED_AT_ORIGIN>LOADING_OR_PICKUP", "ODR", false],
  ["WAITING_AT_ORIGIN>LOADING_OR_PICKUP", "ODR", false],
  ["LOADING_OR_PICKUP>IN_TRANSIT", "ODR", false],
  ["IN_TRANSIT>ARRIVED_AT_DESTINATION", "ODR", false],
  ["ARRIVED_AT_DESTINATION>DELIVERY_IN_PROGRESS", "ODR", false],
  ["DELIVERY_IN_PROGRESS>DELIVERED", "ODR", false],
  ["DELIVERED>EVIDENCE_PENDING", "OMR", false],
  ["EVIDENCE_APPROVED>CLOSED", "OM", false],
  ["ARRIVED_AT_DESTINATION>DELIVERY_FAILED", "OAMD", true],
  ["DELIVERY_IN_PROGRESS>DELIVERY_FAILED", "OAMD", true],
  ["DELIVERY_FAILED>IN_TRANSIT", "OAMD", true],
  ["CONFIRMED>CANCELLED", "OAMD", true],
  ["SCHEDULED>CANCELLED", "OAMD", true],
  ["ASSIGNED>CANCELLED", "OAMD", true],
  ["DRIVER_CONFIRMED>CANCELLED", "OAMD", true],
  ["EN_ROUTE_TO_ORIGIN>CANCELLED", "OAMD", true],
  ["ARRIVED_AT_ORIGIN>CANCELLED", "OAMD", true],
  ["WAITING_AT_ORIGIN>CANCELLED", "OAMD", true],
  ["LOADING_OR_PICKUP>CANCELLED", "OAM", true],
  ["IN_TRANSIT>CANCELLED", "OAM", true],
  ["ARRIVED_AT_DESTINATION>CANCELLED", "OAM", true],
  ["DELIVERY_IN_PROGRESS>CANCELLED", "OAM", true],
  ["DELIVERY_FAILED>CANCELLED", "OAM", true],
];

describe("cambios de estado del viaje por rol", () => {
  it("no hay transiciones genéricas fuera de esta tabla", () => {
    const generic = tripTransitions.filter((t) => !t.dedicatedFlow).map((t) => `${t.from}>${t.to}`);
    expect(generic.sort()).toEqual(TRANSITIONS.map(([key]) => key).sort());
  });

  it.each(TRANSITIONS)("%s → %s", (key, expected, needsReason) => {
    const [from, to] = key.split(">") as [TripStatus, TripStatus];
    expect(who((role) => canTransition(from, to, role))).toBe(expected);
    const first = ROLES[expected[0]!]!;
    expect(transitionRequiresReason(from, to, first)).toBe(needsReason);
  });
});

describe("incidencias y cola sin conexión de oficina", () => {
  it("registrar, seguir y revisar el mensaje al cliente", () => {
    expect(who(canReportIncidents)).toBe("OAMDSR");
    expect(who(canFollowUpIncidents)).toBe("OAMD");
    expect(who(canReviewCustomerMessage)).toBe("OAMD");
  });

  it.each([
    ["incident.report", "OAMDSR"],
    ["driver.create", "OAM"],
  ])("%s → %s", (actionId, expected) => {
    expect(who((role) => SYNC_ACTION_REGISTRY[actionId]!.allowedRoles.includes(role))).toBe(expected);
  });
});
