import { describe, expect, it } from "vitest";
import { officeRule } from "@/lib/server/event-notices";

/** Los asuntos que hoy mandan las acciones a operaciones: a dónde lleva cada aviso y quién lo recibe. */
describe("avisos a operaciones", () => {
  it.each([
    ["Nueva solicitud ACME-SR-1", "request.new", "tenant.requests.manage", "/requests?q=ACME-SR-1"],
    ["Solicitud ACME-SR-1: cancelada", "request.updated", "tenant.requests.manage", "/requests?q=ACME-SR-1"],
    ["Evidencia recibida ACME-TR-1", "evidence.received", "tenant.evidence.approve", "/trips?q=ACME-TR-1"],
    ["Incidencia ACME-TR-1", "incident.reported", "tenant.trips.exception", "/incidents"],
    ["Mensaje para el cliente por revisar ACME-TR-1", "incident.message", "tenant.trips.exception", "/incidents"],
    ["Salida frenada ACME-TR-1", "trip.departure_blocked", "tenant.trips.exception", "/trips?q=ACME-TR-1"],
    ["Algo que todavía no existe", "operations", "tenant.trips.assign", ""],
  ])("%s", (subject, kind, permission, path) => {
    const { rule, reference } = officeRule(subject);
    expect(rule.kind).toBe(kind);
    expect(rule.permission).toBe(permission);
    expect(rule.path(reference)).toBe(path);
  });
});
