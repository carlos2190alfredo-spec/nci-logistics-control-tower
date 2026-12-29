import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Fotos de contenedor y de carga peligrosa (bloque E), con almacén y antivirus locales: solo imágenes, con tope, por
 * permiso y siempre de la propia empresa.
 */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

import { GET as containerPhoto } from "@/app/api/t/[tenantSlug]/containers/[containerId]/photos/[fileId]/route";
import { GET as hazmatPhoto } from "@/app/api/t/[tenantSlug]/hazmat/[shipmentId]/photos/[fileId]/route";
import { MAX_PHOTOS_PER_RECORD } from "@/lib/domain/record-photos";
import { idleActionResult } from "@/lib/server/action-result";
import { uploadContainerPhotoAction, uploadHazmatPhotoAction } from "@/lib/server/record-photo-actions";
import { listRecordPhotos } from "@/lib/server/record-photo-data";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let owner: Member;
let driver: Member;
let otherOwner: Member;
let containerId: string;
let shipmentId: string;
let image: File;

const upload = (recordId: string, kind: string, photo: File, action = uploadContainerPhotoAction, target = tenant) => {
  const data = new FormData();
  data.set("recordId", recordId);
  data.set("kind", kind);
  data.set("photo", photo);
  return action(target.slug, idleActionResult, data);
};
const view = (slug: string, id: string, fileId: string) =>
  containerPhoto(new Request("http://localhost/foto"), { params: Promise.resolve({ tenantSlug: slug, containerId: id, fileId }) });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, tenant.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  driver = await createMember(db, tenant.id, "DRIVER");
  otherOwner = await createMember(db, other.id, "TENANT_OWNER");
  containerId = (
    await db.container.create({
      data: { tenantId: tenant.id, customerAccountId: basics.customerId, reference: "FOTO-1", operationType: "IMPORTACION", size: "S40", type: "SECO" },
    })
  ).id;
  shipmentId = (await db.hazmatShipment.create({ data: { tenantId: tenant.id, reference: "FOTO-HZ", productName: "Diésel" } })).id;
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#aa3311" } }).png().toBuffer();
  image = new File([new Uint8Array(png)], "Entrega 1.png", { type: "image/png" });
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of [tenant.id, other.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner.userId, driver.userId, otherOwner.userId]);
  await db.$disconnect();
});

describe("fotos de contenedor", () => {
  it("se adjuntan, se listan con su clase y se ven con un enlace temporal que queda anotado", async () => {
    actAs(owner);
    expect(await upload(containerId, "eir", image)).toMatchObject({ status: "success" });
    const [photo] = await listRecordPhotos(tenant.id, { containerId });
    expect(photo).toMatchObject({ filename: "eir__entrega-1.png", status: "AVAILABLE" });

    const response = await view(tenant.slug, containerId, photo.id);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("eir__entrega-1.png");
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "container.photo.view", entityId: containerId } })).toBe(1);
    // La foto no queda como documento ni ligada a un viaje: el portal del cliente no la alcanza.
    expect(await db.document.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("no se entrega a otra empresa ni a través de otro contenedor", async () => {
    const [photo] = await listRecordPhotos(tenant.id, { containerId });
    actAs(otherOwner);
    expect((await view(other.slug, containerId, photo.id)).status).toBe(404);
    expect(await upload(containerId, "eir", image, uploadContainerPhotoAction, other)).toMatchObject({ status: "error" });
    actAs(owner);
    const second = await db.container.create({
      data: { tenantId: tenant.id, customerAccountId: basics.customerId, reference: "FOTO-2", operationType: "IMPORTACION", size: "S20", type: "SECO" },
    });
    expect((await view(tenant.slug, second.id, photo.id)).status).toBe(404);
  });

  it("el conductor no sube ni ve", async () => {
    const [photo] = await listRecordPhotos(tenant.id, { containerId });
    actAs(driver);
    await expect(upload(containerId, "eir", image)).rejects.toThrow("REDIRECT:");
    await expect(view(tenant.slug, containerId, photo.id)).rejects.toThrow("REDIRECT:");
  });

  it("solo imágenes, con una clase válida", async () => {
    actAs(owner);
    const pdf = new File([new Uint8Array(Buffer.from("%PDF-1.4 prueba de archivo"))], "eir.pdf", { type: "application/pdf" });
    expect(await upload(containerId, "eir", pdf)).toMatchObject({ status: "error" });
    const fake = new File([new Uint8Array(Buffer.from("esto no es una imagen, es texto"))], "eir.png", { type: "image/png" });
    expect(await upload(containerId, "eir", fake)).toMatchObject({ status: "error" });
    expect(await upload(containerId, "hds", image)).toMatchObject({ status: "error" });
    expect(await listRecordPhotos(tenant.id, { containerId })).toHaveLength(1);
  });

  it(`no pasa de ${MAX_PHOTOS_PER_RECORD} fotos`, async () => {
    actAs(owner);
    const missing = MAX_PHOTOS_PER_RECORD - (await db.fileAttachment.count({ where: { containerId } }));
    await db.fileAttachment.createMany({
      data: Array.from({ length: missing }, (_, i) => ({
        tenantId: tenant.id, containerId, filename: `foto__${i}.png`, mimeType: "image/png", sizeBytes: 10,
        status: "AVAILABLE" as const, bucket: "prueba", quarantineKey: `quarantine/prueba-${i}`,
      })),
    });
    expect(await upload(containerId, "foto", image)).toMatchObject({ status: "error", message: expect.stringContaining("máximo") });
    expect(await db.fileAttachment.count({ where: { containerId } })).toBe(MAX_PHOTOS_PER_RECORD);
  });

  it("un contenedor cancelado no admite fotos", async () => {
    actAs(owner);
    const cancelled = await db.container.create({
      data: { tenantId: tenant.id, customerAccountId: basics.customerId, reference: "FOTO-X", operationType: "IMPORTACION", size: "S20", type: "SECO", status: "CANCELADO" },
    });
    expect(await upload(cancelled.id, "eir", image)).toMatchObject({ status: "error" });
    expect(await db.fileAttachment.count({ where: { containerId: cancelled.id } })).toBe(0);
  });
});

describe("hoja de seguridad de una carga", () => {
  it("se adjunta y se ve", async () => {
    actAs(owner);
    expect(await upload(shipmentId, "hds", image, uploadHazmatPhotoAction)).toMatchObject({ status: "success" });
    const [photo] = await listRecordPhotos(tenant.id, { hazmatShipmentId: shipmentId });
    const response = await hazmatPhoto(new Request("http://localhost/foto"), {
      params: Promise.resolve({ tenantSlug: tenant.slug, shipmentId, fileId: photo.id }),
    });
    expect(response.status).toBe(303);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "hazmat.photo.upload", entityId: shipmentId } })).toBe(1);
  });
});
