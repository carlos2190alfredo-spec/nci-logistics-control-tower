import { describe, expect, it } from "vitest";
import { isTenantPath } from "@/lib/domain/notice-links";

describe("enlace de un aviso", () => {
  it.each(["/t/acme", "/t/acme/trips", "/t/acme/requests?q=A-1", "/t/acme?q=1"])("admite %s", (href) => {
    expect(isTenantPath(href, "acme")).toBe(true);
  });

  it.each([
    null,
    "",
    "/t/acme-otra/trips",
    "/t/otra/trips",
    "/platform/tenants",
    "https://ejemplo.test/t/acme/",
    "//ejemplo.test",
    "/t/acme/../otra",
    "/t/acme\\ejemplo.test",
  ])("descarta %s", (href) => {
    expect(isTenantPath(href, "acme")).toBe(false);
  });
});
