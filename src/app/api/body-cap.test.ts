import { describe, expect, it, vi } from "vitest";

/**
 * El tope de tamaño de las rutas vale también sin `Content-Length` (un envío por trozos no lo trae): se deja de leer al
 * pasarlo y se responde lo mismo que cuando la cabecera lo declara.
 */
vi.mock("@/lib/server/api-tenant", () => ({
  getApiTenantPermission: async () => ({ ok: true, user: { id: "u1", name: "Ana" }, tenant: { id: "t1", slug: "acme" }, membership: { role: "DRIVER" } }),
}));
vi.mock("@/lib/server/auth", () => ({ getApiSessionUser: async () => ({ id: "u1", name: "Ana" }), resolveTenantAccess: vi.fn() }));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ driver: { findFirst: async () => ({ id: "d1" }) } }) }));
vi.mock("@/lib/server/offline-sync", () => ({ processOfflineBatch: vi.fn() }));
vi.mock("@/lib/server/sync-actions/processor", () => ({ processSyncActionBatch: vi.fn() }));
vi.mock("@/lib/server/live-location", () => ({ recordLivePoint: vi.fn(), resolveDeviceCode: vi.fn(), touchDevice: vi.fn() }));
vi.mock("@/lib/server/file-pipeline", () => ({ processUploadThroughPipeline: vi.fn() }));
vi.mock("@/lib/server/late-evidence", () => ({ authorizeLateUpload: vi.fn(), recordLatePhoto: vi.fn() }));

import { POST as device } from "@/app/api/live-location/device/route";
import { POST as actions } from "@/app/api/sync/actions/route";
import { POST as attachment } from "@/app/api/t/[tenantSlug]/driver/attachment/route";
import { POST as liveLocation } from "@/app/api/t/[tenantSlug]/driver/live-location/route";
import { POST as telemetry } from "@/app/api/t/[tenantSlug]/driver/pwa-telemetry/route";
import { POST as sync } from "@/app/api/t/[tenantSlug]/driver/sync/route";

const tenant = { params: Promise.resolve({ tenantSlug: "acme" }) };
const JSON_TYPE = "application/json";

type Route = {
  name: string;
  post: (request: Request) => Promise<Response>;
  type: string;
  cap: number;
  tooLarge: string | null;
  /** Lo que responde a un cuerpo «x» que sí cabe: prueba que se leyó y siguió. */
  small: number;
};

const routes: Route[] = [
  { name: "driver/sync", post: (r) => sync(r, tenant), type: JSON_TYPE, cap: 512 * 1024, tooLarge: "INVALID_PAYLOAD", small: 400 },
  { name: "driver/attachment", post: (r) => attachment(r, tenant), type: "multipart/form-data; boundary=x", cap: 3 * 1024 * 1024 + 64 * 1024, tooLarge: "FILE_TOO_LARGE", small: 400 },
  { name: "driver/live-location", post: (r) => liveLocation(r, tenant), type: JSON_TYPE, cap: 1024, tooLarge: "INVALID_PAYLOAD", small: 400 },
  { name: "driver/pwa-telemetry", post: (r) => telemetry(r, tenant), type: JSON_TYPE, cap: 4096, tooLarge: "PAYLOAD_TOO_LARGE", small: 400 },
  { name: "live-location/device", post: device, type: "application/x-www-form-urlencoded", cap: 4 * 1024, tooLarge: null, small: 401 },
  { name: "sync/actions", post: actions, type: JSON_TYPE, cap: 512 * 1024, tooLarge: "INVALID_PAYLOAD", small: 400 },
];

/** Un cuerpo por trozos, sin `Content-Length`. */
function chunked(type: string, chunks: number, bytes: number) {
  const state = { sent: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent === chunks) return controller.close();
      state.sent += 1;
      controller.enqueue(new Uint8Array(bytes).fill(120));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const request = new Request("http://localhost:3000/api/x", {
    method: "POST",
    headers: { "content-type": type, host: "localhost:3000", origin: "http://localhost:3000" },
    body,
    duplex: "half",
  } as RequestInit);
  return { request, state };
}

describe.each(routes)("tope de tamaño sin Content-Length: $name", ({ post, type, cap, tooLarge, small }) => {
  it("corta la lectura al pasarlo y responde 413", async () => {
    const { request, state } = chunked(type, 20, Math.ceil(cap / 4));
    expect(request.headers.get("content-length")).toBeNull();
    const response = await post(request);
    expect(response.status).toBe(413);
    if (tooLarge) expect(await response.json()).toMatchObject({ error: tooLarge });
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(20);
  });

  it("lo que cabe se sigue leyendo", async () => {
    expect((await post(chunked(type, 1, 1).request)).status).toBe(small);
  });
});
