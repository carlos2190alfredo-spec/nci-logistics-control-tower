import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";
const KEY = "tenants/acme/branding/logo-x.png";

const mocks = vi.hoisted(() => {
  const tx = { tenantBranding: { upsert: vi.fn(), updateMany: vi.fn() } };
  return {
    tx,
    db: { $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)) },
    branding: null as null | { logoKey: string | null; logoMime: string | null },
    upload: vi.fn(),
    read: vi.fn(),
    audit: vi.fn(),
  };
});

vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: vi.fn(async () => ({
    user: { id: "u1" },
    tenant: { id: TENANT, slug: "acme", name: "Acme" },
    membership: { role: "TENANT_OWNER" },
  })),
  requireTenantAccess: vi.fn(async () => ({ tenant: { id: TENANT, branding: mocks.branding } })),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/plan-features", () => ({ hasPlanFeature: async () => true, planFeatureMessage: () => "" }));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/storage", async (original) => ({
  ...(await original<typeof import("@/lib/server/storage")>()),
  uploadBuffer: mocks.upload,
  readObject: mocks.read,
}));

import { GET } from "@/app/api/t/[tenantSlug]/branding/logo/route";
import { idleActionResult } from "@/lib/server/action-result";
import { generateProofOfDeliveryPdf } from "@/lib/server/pod-pdf";
import { removeTenantLogoAction, uploadTenantLogoAction } from "@/lib/server/settings-actions";

const png = () =>
  sharp({ create: { width: 1200, height: 300, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } } })
    .png()
    .toBuffer();

function upload(body: Buffer, name: string, type: string) {
  const data = new FormData();
  data.set("logo", new File([new Uint8Array(body)], name, { type }));
  return uploadTenantLogoAction("acme", idleActionResult, data);
}
const remove = () => removeTenantLogoAction("acme", idleActionResult, new FormData());
const get = () => GET(new Request("http://localhost/api"), { params: Promise.resolve({ tenantSlug: "acme" }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.branding = null;
});

describe("logotipo de la empresa (ADR-086)", () => {
  it("guarda la imagen reconstruida, reducida y con una ruta que arma el servidor", async () => {
    const result = await upload(await png(), "../../otra-empresa.png", "image/png");
    expect(result.status).toBe("success");
    const stored = mocks.upload.mock.calls[0]![0];
    expect(stored.objectKey).toMatch(/^tenants\/acme\/branding\/logo-[0-9a-f-]{36}\.png$/);
    expect(await sharp(stored.body).metadata()).toMatchObject({ format: "png", width: 512, height: 128 });
    expect(mocks.tx.tenantBranding.upsert.mock.calls[0]![0]).toMatchObject({
      where: { tenantId: TENANT },
      update: { logoKey: stored.objectKey, logoMime: "image/png" },
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ tenantId: TENANT, action: "tenant.logo.update" }), mocks.tx);
  });

  it("no guarda WEBP, PDF, SVG ni una imagen dañada", async () => {
    const webp = await sharp(await png()).webp().toBuffer();
    const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
    for (const [body, name, type] of [
      [webp, "a.webp", "image/webp"],
      [Buffer.from(`%PDF-1.4${" ".repeat(64)}`), "a.pdf", "application/pdf"],
      [Buffer.from(`<svg>${" ".repeat(64)}</svg>`), "a.svg", "image/svg+xml"],
      [webp, "a.png", "image/png"],
      [broken, "a.png", "image/png"],
    ] as const) {
      expect((await upload(body, name, type)).status).toBe("error");
    }
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("quita solo el de la empresa de la sesión y audita solo si había uno", async () => {
    mocks.tx.tenantBranding.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect((await remove()).status).toBe("success");
    expect(mocks.tx.tenantBranding.updateMany.mock.calls[0]![0]).toEqual({
      where: { tenantId: TENANT, logoKey: { not: null } },
      data: { logoKey: null, logoMime: null, logoUpdatedAt: null },
    });
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    await remove();
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });

  it("la ruta sirve el archivo de la empresa de la sesión con su tipo y sin adivinar contenido", async () => {
    mocks.branding = { logoKey: KEY, logoMime: "image/png" };
    mocks.read.mockResolvedValue(Buffer.from("imagen"));
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("imagen");
    expect(mocks.read).toHaveBeenCalledWith(KEY);
  });

  it("la ruta no lee nada sin logotipo o con un tipo que no es PNG ni JPG", async () => {
    expect((await get()).status).toBe(404);
    mocks.branding = { logoKey: KEY, logoMime: "image/svg+xml" };
    expect((await get()).status).toBe(404);
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.branding = { logoKey: KEY, logoMime: "image/png" };
    mocks.read.mockRejectedValueOnce(new Error("sin almacenamiento"));
    expect((await get()).status).toBe(503);
  });

  it("el comprobante de entrega lleva el logotipo y sale igual si no se puede leer", async () => {
    const trip = {
      id: "t1", reference: "V-1", origin: "A", destination: "B", scheduledAt: new Date(),
      tenant: { name: "Acme", branding: { wordmark: "Acme", logoKey: KEY, logoMime: "image/png" } },
      customerAccount: { name: "Cliente" }, serviceType: { name: "Entrega" },
      vehicle: null, equipment: null, driver: null, proof: null, documents: [], fileAttachments: [], events: [],
    } as unknown as Parameters<typeof generateProofOfDeliveryPdf>[0];

    mocks.read.mockResolvedValueOnce(await png());
    const withLogo = (await generateProofOfDeliveryPdf(trip)).toString("latin1");
    expect(mocks.read).toHaveBeenCalledWith(KEY);
    expect(withLogo).toContain("/Subtype /Image");

    mocks.read.mockResolvedValueOnce(await sharp(await png()).jpeg().toBuffer());
    const jpeg = { ...trip, tenant: { name: "Acme", branding: { wordmark: "Acme", logoKey: KEY, logoMime: "image/jpeg" } } };
    expect((await generateProofOfDeliveryPdf(jpeg as typeof trip)).toString("latin1")).toContain("/Subtype /Image");

    mocks.read.mockRejectedValueOnce(new Error("sin almacenamiento"));
    const without = (await generateProofOfDeliveryPdf(trip)).toString("latin1");
    expect(without.startsWith("%PDF")).toBe(true);
    expect(without).not.toContain("/Subtype /Image");
  });
});
