import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Portal del cliente: cada cuenta gestiona solo sus contactos y sus borradores y ve solo el detalle de sus solicitudes.
 * Un identificador de otra cuenta de la misma empresa no existe.
 */
const session = vi.hoisted(() => ({ current: null as unknown }));
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/auth", () => ({ requireCustomerMembership: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: notify }));

import PortalRequestPage from "@/app/t/[tenantSlug]/portal/requests/[requestId]/page";
import CustomerPortalPage from "@/app/t/[tenantSlug]/portal/page";
import { idleActionResult } from "@/lib/server/action-result";
import { createServiceRequestAction, updateDraftRequestAction } from "@/lib/server/actions";
import { createPortalContactAction, deletePortalContactAction, updatePortalContactAction } from "@/lib/server/portal-contact-actions";

const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
let otherCustomerId: string;
const users: string[] = [];

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const requestForm = (values: Record<string, string> = {}) =>
  form({
    serviceTypeId: basics.serviceTypeId,
    origin: "Puerto de Cristóbal",
    destination: "Bodega Juan Díaz",
    requestedDate: "2027-03-01T09:30",
    contactName: "Ana",
    contactPhone: "6000-0000",
    containerNumber: "MSCU1234567",
    containerSize: "40HC",
    containerType: "Dry",
    shippingLine: "Naviera",
    terminal: "MIT",
    sealNumber: "S-1",
    loadStatus: "LOADED",
    emptyReturnRequired: "NO",
    bookingReference: "BK-1",
    ...values,
  });
const detail = (requestId: string) => PortalRequestPage({ params: Promise.resolve({ tenantSlug: tenant.slug, requestId }) });

let contactOfOther: string;
let requestOfOther: string;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  const other = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-2", name: "Otro cliente" } });
  otherCustomerId = other.id;
  const user = await createTestUser(db, "portal");
  users.push(user.id);
  const account = await db.customerAccount.findUniqueOrThrow({ where: { id: basics.customerId } });
  session.current = {
    user: { id: user.id, name: "Portal" },
    tenant: { id: tenant.id, slug: tenant.slug, name: "Empresa", branding: null, isDemo: false },
    membership: { role: "CUSTOMER_ADMIN" },
    customerAccount: account,
  };
  contactOfOther = (await db.customerContact.create({ data: { tenantId: tenant.id, customerAccountId: otherCustomerId, name: "Ajeno", email: "ajeno@zz-db.local" } })).id;
  requestOfOther = (
    await db.serviceRequest.create({
      data: {
        tenantId: tenant.id, customerAccountId: otherCustomerId, serviceTypeId: basics.serviceTypeId, reference: "AJENA-1",
        status: "DRAFT", origin: "A", destination: "B", requestedDate: new Date("2027-03-01T12:00:00Z"),
      },
    })
  ).id;
});

beforeEach(() => notify.mockClear());

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("contactos del portal", () => {
  it("crea, edita y elimina los propios, con constancia", async () => {
    expect(await createPortalContactAction(tenant.slug, idleActionResult, form({ name: "Luis", email: "luis@zz-db.local" }))).toMatchObject({ status: "success" });
    const mine = await db.customerContact.findFirstOrThrow({ where: { tenantId: tenant.id, customerAccountId: basics.customerId } });
    expect(await updatePortalContactAction(tenant.slug, mine.id, idleActionResult, form({ name: "Luis P", email: "luis@zz-db.local", phone: "6111" }))).toMatchObject({ status: "success" });
    expect(await deletePortalContactAction(tenant.slug, mine.id, idleActionResult, form({}))).toMatchObject({ status: "success" });
    const actions = await db.auditLog.findMany({ where: { tenantId: tenant.id, entity: "CustomerContact" }, select: { action: true, actorRole: true } });
    expect(actions.map((row) => row.action).sort()).toEqual(["customer_contact.create", "customer_contact.delete", "customer_contact.update"]);
    expect(actions.every((row) => row.actorRole === "CUSTOMER_ADMIN")).toBe(true);
  });

  it("no toca los de otra cuenta", async () => {
    expect(await updatePortalContactAction(tenant.slug, contactOfOther, idleActionResult, form({ name: "Robado", email: "x@zz-db.local" }))).toMatchObject({ status: "error" });
    expect(await deletePortalContactAction(tenant.slug, contactOfOther, idleActionResult, form({}))).toMatchObject({ status: "error" });
    expect(await db.customerContact.findUniqueOrThrow({ where: { id: contactOfOther } })).toMatchObject({ name: "Ajeno" });
  });
});

describe("borrador y detalle", () => {
  it("un borrador no avisa a nadie; al enviarlo sí, y deja de poder editarse", async () => {
    expect(await createServiceRequestAction(tenant.slug, idleActionResult, requestForm({ intent: "DRAFT" }))).toMatchObject({ status: "success", message: expect.stringContaining("Borrador") });
    expect(notify).not.toHaveBeenCalled();
    const draft = await db.serviceRequest.findFirstOrThrow({ where: { tenantId: tenant.id, customerAccountId: basics.customerId } });

    expect(await updateDraftRequestAction(tenant.slug, draft.id, idleActionResult, requestForm({ intent: "DRAFT", destination: "Balboa" }))).toMatchObject({ status: "success" });
    expect(notify).not.toHaveBeenCalled();
    expect(await updateDraftRequestAction(tenant.slug, draft.id, idleActionResult, requestForm({ intent: "REQUESTED", destination: "Balboa" }))).toMatchObject({ status: "success" });
    expect(await db.serviceRequest.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "REQUESTED", destination: "Balboa" });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ recipient: "operations", subject: `Nueva solicitud ${draft.reference}` }));
    expect(await updateDraftRequestAction(tenant.slug, draft.id, idleActionResult, requestForm({ intent: "DRAFT" }))).toMatchObject({ status: "error" });
    await expect(detail(draft.id)).resolves.toBeTruthy();
  });

  it("el borrador y el detalle de otra cuenta no existen", async () => {
    expect(await updateDraftRequestAction(tenant.slug, requestOfOther, idleActionResult, requestForm())).toMatchObject({ status: "error" });
    expect(await db.serviceRequest.findUniqueOrThrow({ where: { id: requestOfOther } })).toMatchObject({ status: "DRAFT", origin: "A" });
    await expect(detail(requestOfOther)).rejects.toThrow("NOT_FOUND");
    await expect(detail("no-es-un-id")).rejects.toThrow("NOT_FOUND");
  });

  it("la página principal consulta con y sin filtro de estado", async () => {
    for (const searchParams of [{}, { estado: "REQUESTED" }, { estado: "toString" }]) {
      await expect(
        CustomerPortalPage({ params: Promise.resolve({ tenantSlug: tenant.slug }), searchParams: Promise.resolve(searchParams) }),
      ).resolves.toBeTruthy();
    }
  });
});
