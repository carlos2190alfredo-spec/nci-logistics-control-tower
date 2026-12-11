import { describe, expect, it } from "vitest";
import {
  evaluateAuditGate,
  type AuditAdvisory,
  type AuditException,
} from "./audit-gate";

const NOW = new Date("2026-12-12T00:00:00Z");
const adv = (id: string, severity: string, module = "pkg"): AuditAdvisory => ({
  github_advisory_id: id,
  severity,
  module_name: module,
  title: `t ${id}`,
});
const exc = (id: string, expires = "2027-03-01"): AuditException => ({
  id,
  reason: "No alcanzable",
  expires,
});

describe("evaluateAuditGate", () => {
  it("sin avisos pasa", () => {
    expect(evaluateAuditGate({}, [], NOW).ok).toBe(true);
  });

  it("los moderados y bajos no bloquean", () => {
    expect(
      evaluateAuditGate(
        { 1: adv("GHSA-a", "moderate"), 2: adv("GHSA-b", "low") },
        [],
        NOW,
      ).ok,
    ).toBe(true);
  });

  it("un alto o crítico sin excepción bloquea", () => {
    const r = evaluateAuditGate(
      { 1: adv("GHSA-a", "high", "next"), 2: adv("GHSA-b", "critical") },
      [],
      NOW,
    );
    expect(r.ok).toBe(false);
    expect(r.blocking.map((b) => b.id)).toEqual(["GHSA-a", "GHSA-b"]);
  });

  it("una excepción vigente lo acepta", () => {
    const r = evaluateAuditGate(
      { 1: adv("GHSA-a", "high") },
      [exc("GHSA-a")],
      NOW,
    );
    expect(r.ok).toBe(true);
    expect(r.accepted).toEqual([{ id: "GHSA-a", module: "pkg" }]);
  });

  it("una excepción vencida vuelve a bloquear y se informa", () => {
    const r = evaluateAuditGate(
      { 1: adv("GHSA-a", "high") },
      [exc("GHSA-a", "2026-12-11")],
      NOW,
    );
    expect(r.ok).toBe(false);
    expect(r.expired.map((e) => e.id)).toEqual(["GHSA-a"]);
  });

  it("una fecha ilegible no sirve de excepción", () => {
    expect(
      evaluateAuditGate(
        { 1: adv("GHSA-a", "critical") },
        [exc("GHSA-a", "pronto")],
        NOW,
      ).ok,
    ).toBe(false);
  });

  it("la excepción de un aviso no cubre otro", () => {
    expect(
      evaluateAuditGate({ 1: adv("GHSA-b", "high") }, [exc("GHSA-a")], NOW).ok,
    ).toBe(false);
  });
});
