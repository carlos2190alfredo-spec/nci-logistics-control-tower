import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleRoutesProvider } from "@/lib/routes/providers/google-routes-provider";
import { getPlatformNavGroups } from "@/lib/ui/platform-nav";
import { getTenantAdminNavGroups } from "@/lib/ui/tenant-admin-nav";

const hrefs = (groups: Array<{ items: Array<{ href: string }> }>) => groups.flatMap((group) => group.items.map((item) => item.href));

afterEach(() => vi.unstubAllGlobals());

describe("integraciones sin proveedor (INT-09)", () => {
  it("no aparecen en ningún menú", () => {
    expect(hrefs(getTenantAdminNavGroups("acme", "TENANT_OWNER")).filter((href) => href.includes("integrations"))).toEqual([]);
    expect(hrefs(getPlatformNavGroups()).filter((href) => href.includes("integrations"))).toEqual([]);
    expect(getPlatformNavGroups().filter((group) => group.items.length === 0)).toEqual([]);
  });
});

describe("Google Routes (INT-10)", () => {
  it("la llamada tiene tiempo límite", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    await new GoogleRoutesProvider("clave-falsa").estimate({
      tenantId: "t", tripId: "v", waypoints: [], origin: { latitude: 1, longitude: 1 }, destination: { latitude: 2, longitude: 2 },
    });
    expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
});
