import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => {
  const tx = { customerContact: { create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() } };
  return {
    tx,
    db: {
      customerAccount: { findFirst: vi.fn() },
      customerContact: { findFirst: vi.fn() },
      $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)),
    },
    audit: vi.fn(),
  };
});

vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: vi.fn(async () => ({
    user: { id: "u1" },
    tenant: { id: TENANT, slug: "acme" },
    membership: { role: "OPERATIONS_MANAGER" },
  })),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import {
  createCustomerContactAction,
  deleteCustomerContactAction,
  updateCustomerContactAction,
} from "@/lib/server/customer-contact-actions";

function form(values: Record<string, string> = { name: "Ana Ruiz", email: "ana@cliente.test", phone: "" }) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.customerAccount.findFirst.mockResolvedValue({ id: CUSTOMER });
  mocks.db.customerContact.findFirst.mockResolvedValue({ id: CONTACT, customerAccountId: CUSTOMER, name: "Ana", email: "a@b.test", phone: null });
  mocks.tx.customerContact.create.mockResolvedValue({ id: CONTACT });
  mocks.tx.customerContact.deleteMany.mockResolvedValue({ count: 1 });
});

describe("contactos del cliente", () => {
  it("se agregan al cliente de la empresa, con auditoría en la transacción", async () => {
    expect((await createCustomerContactAction("acme", CUSTOMER, idleActionResult, form())).status).toBe("success");
    expect(mocks.db.customerAccount.findFirst.mock.calls[0]![0].where).toEqual({ id: CUSTOMER, tenantId: TENANT });
    expect(mocks.tx.customerContact.create.mock.calls[0]![0].data).toEqual({
      tenantId: TENANT, customerAccountId: CUSTOMER, name: "Ana Ruiz", email: "ana@cliente.test", phone: null,
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "customer_contact.create" }), mocks.tx);
  });

  it("exige un correo válido y un cliente de la empresa", async () => {
    expect((await createCustomerContactAction("acme", CUSTOMER, idleActionResult, form({ name: "Ana", email: "no" }))).status).toBe("error");
    mocks.db.customerAccount.findFirst.mockResolvedValueOnce(null);
    expect((await createCustomerContactAction("acme", CUSTOMER, idleActionResult, form())).status).toBe("error");
    expect(mocks.tx.customerContact.create).not.toHaveBeenCalled();
  });

  it("se editan y se eliminan solo los de la empresa", async () => {
    expect((await updateCustomerContactAction("acme", CONTACT, idleActionResult, form())).status).toBe("success");
    expect(mocks.tx.customerContact.updateMany.mock.calls[0]![0].where).toEqual({ id: CONTACT, tenantId: TENANT });
    expect((await deleteCustomerContactAction("acme", CONTACT, idleActionResult, new FormData())).status).toBe("success");
    expect(mocks.tx.customerContact.deleteMany.mock.calls[0]![0].where).toEqual({ id: CONTACT, tenantId: TENANT });

    mocks.db.customerContact.findFirst.mockResolvedValue(null);
    expect((await updateCustomerContactAction("acme", CONTACT, idleActionResult, form())).status).toBe("error");
    expect((await deleteCustomerContactAction("acme", CONTACT, idleActionResult, new FormData())).status).toBe("error");
    expect(mocks.tx.customerContact.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.tx.customerContact.deleteMany).toHaveBeenCalledTimes(1);
  });
});
