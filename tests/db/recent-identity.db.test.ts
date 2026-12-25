import { createHash, randomBytes } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformRole, TenantRole } from "../../src/generated/prisma";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, markIdentityVerified, type Member } from "./helpers/session";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";
import { softAuthenticator } from "./helpers/webauthn";

/**
 * SEG-08 (ADR-078): cambiar roles, activar integraciones y anular exigen haber demostrado la identidad en los últimos
 * 15 minutos, en ESTA sesión. Guardas de sesión reales; solo se simulan la cookie, el correo y los avisos.
 */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({
      get: () => (currentSession.token ? { value: currentSession.token } : undefined),
      set: (_name: string, value: string) => {
        currentSession.token = value;
      },
      delete: vi.fn(),
    }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/server/welcome-mail", () => ({
  consumeOnboardingMailQuota: async () => true,
  sendMemberWelcomeMail: async () => ({ ok: true }),
  sendCustomerWelcomeMail: async () => ({ ok: true }),
  sendOwnerWelcomeMail: async () => ({ ok: true }),
}));
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  trySendMail: async () => ({ ok: true }),
}));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
// Hoy ningún conector tiene proveedor (ADR-068): aquí se simula que GPS ya lo tiene para probar su activación.
vi.mock("@/lib/integrations/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/registry")>()),
  assertConnectorAvailable: () => {},
}));

import { EXTERNAL_AI_CONSENT_VERSION } from "@/lib/ai/external-consent";
import { idleActionResult } from "@/lib/server/action-result";
import { loginAction, transitionTripAction } from "@/lib/server/actions";
import { setExternalAiConsentAction, toggleAiSettingAction } from "@/lib/server/ai-actions";
import { signIn } from "@/lib/server/auth";
import { pruneExpiredRecords } from "@/lib/server/cron-maintenance";
import { annulBillingMarkAction } from "@/lib/server/billing-actions";
import { hashPassword } from "@/lib/server/crypto";
import { createCustomerUserAction, setCustomerAccessActiveAction } from "@/lib/server/customer-user-actions";
import { voidFinancialEntryAction } from "@/lib/server/finance-actions";
import { saveIntegrationConfigAction, toggleIntegrationAction } from "@/lib/server/integration-actions";
import { createInvitation, revokeInvitation } from "@/lib/server/invitation-actions";
import { transitionMaintenanceOrderAction } from "@/lib/server/maintenance-actions";
import { activateMfaAction, requireRecentMfaOrPasswordAction, setupMfaAction, verifyMfaLoginAction } from "@/lib/server/mfa-actions";
import { encryptSecret, generateTotpSecret, hashRecoveryCode } from "@/lib/server/mfa-crypto";
import { beginPasskeyReauthAction, finishPasskeyReauthAction } from "@/lib/server/passkey-actions";
import { finishPasskeyRegistration, startPasskeyRegistration } from "@/lib/server/passkeys";
import { createTenantFullAction } from "@/lib/server/tenant-actions";
import { createTenantUserAction, toggleMembershipAction, updateTenantUserAction } from "@/lib/server/tenant-user-actions";
import { revokeTrackingLinkAction } from "@/lib/server/tracking-actions";

const db = connectTestDb();
const RP = { rpID: "localhost", origin: "http://localhost:3000" };
const previousEnv = {
  appUrl: process.env.NEXT_PUBLIC_APP_URL,
  aiReview: process.env.AI_EXTERNAL_LEGAL_REVIEW,
};
const password = randomBytes(18).toString("base64url");
let passwordHash: string;
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
const userIds: string[] = [];
const createdTenantSlugs: string[] = [];
let seq = 0;

const next = () => (seq += 1);
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
/** Lo que devuelve la acción, o el destino si redirige (así terminan las acciones que salen bien). */
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    (value) => value,
    (error: Error) => error.message,
  );
const sessionIdOf = async (token: string) =>
  (await db.session.findUniqueOrThrow({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } })).id;
const confirm = async (member: Member, minutesAgo = 0) =>
  markIdentityVerified(db, member.userId, await sessionIdOf(member.token), minutesAgo);

async function member(role: TenantRole, options: { mfa?: boolean; recentIdentity?: boolean; in?: TestTenant } = {}) {
  const created = await createMember(db, (options.in ?? tenant).id, role, {
    mfa: options.mfa,
    recentIdentity: options.recentIdentity ?? false,
  });
  userIds.push(created.userId);
  return created;
}

async function platformAdmin() {
  const who = await member("DISPATCHER", { mfa: true });
  await db.tenantMembership.deleteMany({ where: { userId: who.userId } });
  await db.user.update({ where: { id: who.userId }, data: { platformRole: "PLATFORM_SUPER_ADMIN" satisfies PlatformRole } });
  return who;
}

async function trip(status: "CONFIRMED" | "CLOSED" = "CONFIRMED", target = tenant, base = basics) {
  return db.trip.create({
    data: {
      tenantId: target.id,
      customerAccountId: base.customerId,
      serviceTypeId: base.serviceTypeId,
      reference: `ZZ-SEG8-${next()}`,
      status,
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date(),
    },
  });
}

async function portalUser() {
  const user = await createTestUser(db, "portal");
  userIds.push(user.id);
  return db.customerMembership.create({
    data: { tenantId: tenant.id, customerAccountId: basics.customerId, userId: user.id, role: "CUSTOMER_VIEWER" },
  });
}

async function gpsIntegration(enabled: boolean) {
  const connector =
    (await db.integrationConnector.findFirst({ where: { type: "GPS" } })) ??
    (await db.integrationConnector.create({ data: { type: "GPS", name: "GPS", description: "GPS", version: "1.0.0" } }));
  await db.tenantIntegration.deleteMany({ where: { tenantId: tenant.id } });
  return db.tenantIntegration.create({
    data: { tenantId: tenant.id, connectorId: connector.id, enabled, status: enabled ? "ENABLED" : "DISABLED" },
  });
}

const consentConfig = {
  externalAiConsent: { version: EXTERNAL_AI_CONSENT_VERSION, grantedAt: new Date().toISOString(), grantedByUserId: "zz" },
};
const aiSetting = (data: { enabled: boolean; config: object }) =>
  db.tenantAiSetting.upsert({ where: { tenantId: tenant.id }, update: data, create: { tenantId: tenant.id, ...data } });

type Gated = {
  name: string;
  actor: () => Promise<Member>;
  /** Prepara datos nuevos y devuelve cómo llamar a la acción y cómo saber si se aplicó. */
  arrange: (actor: Member) => Promise<{ run: () => Promise<unknown>; applied: () => Promise<boolean> }>;
  /** Cómo se ve el rechazo cuando la acción no devuelve un `ActionResult`. */
  refusal?: object;
};

const owner = () => member("TENANT_OWNER");

const GATED: Gated[] = [
  {
    name: "createTenantUserAction (da un rol)",
    actor: owner,
    arrange: async () => {
      const email = `nuevo-${next()}-${randomBytes(3).toString("hex")}@zz-db.local`;
      return {
        run: () => createTenantUserAction(tenant.slug, idleActionResult, form({ name: "Persona Nueva", email, role: "DISPATCHER" })),
        applied: async () => (await db.user.count({ where: { email } })) === 1,
      };
    },
  },
  {
    name: "updateTenantUserAction (cambia un rol)",
    actor: owner,
    arrange: async () => {
      const target = await member("DISPATCHER");
      const row = await db.tenantMembership.findFirstOrThrow({ where: { userId: target.userId } });
      return {
        run: () => updateTenantUserAction(tenant.slug, row.id, idleActionResult, form({ name: "Persona", role: "TENANT_ADMIN", active: "on" })),
        applied: async () => (await db.tenantMembership.findUniqueOrThrow({ where: { id: row.id } })).role === "TENANT_ADMIN",
      };
    },
  },
  {
    name: "toggleMembershipAction (quita o devuelve un rol)",
    actor: owner,
    arrange: async () => {
      const target = await member("DISPATCHER");
      const row = await db.tenantMembership.findFirstOrThrow({ where: { userId: target.userId } });
      return {
        run: () => toggleMembershipAction(idleActionResult, form({ tenantSlug: tenant.slug, membershipId: row.id })),
        applied: async () => (await db.tenantMembership.findUniqueOrThrow({ where: { id: row.id } })).active === false,
      };
    },
  },
  {
    name: "createInvitation (invita con un rol)",
    actor: owner,
    arrange: async () => {
      const email = `invitada-${next()}@zz-db.local`;
      return {
        run: () => createInvitation(tenant.slug, email, "TENANT_ADMIN"),
        applied: async () => (await db.userInvitation.count({ where: { tenantId: tenant.id, email } })) === 1,
      };
    },
  },
  {
    name: "createCustomerUserAction (da acceso al portal)",
    actor: owner,
    arrange: async () => {
      const email = `portal-${next()}-${randomBytes(3).toString("hex")}@zz-db.local`;
      return {
        run: () =>
          createCustomerUserAction(
            tenant.slug,
            idleActionResult,
            form({ customerAccountId: basics.customerId, name: "Contacto", email, role: "CUSTOMER_ADMIN" }),
          ),
        applied: async () => (await db.customerMembership.count({ where: { tenantId: tenant.id, user: { email } } })) === 1,
      };
    },
  },
  {
    name: "setCustomerAccessActiveAction (quita acceso al portal)",
    actor: owner,
    arrange: async () => {
      const row = await portalUser();
      return {
        run: () => setCustomerAccessActiveAction(tenant.slug, row.id, false),
        applied: async () => (await db.customerMembership.findUniqueOrThrow({ where: { id: row.id } })).active === false,
      };
    },
  },
  {
    name: "createTenantFullAction (nombra propietario de una empresa nueva)",
    actor: platformAdmin,
    arrange: async () => {
      const slug = `zz-db-seg8-${next()}-${randomBytes(3).toString("hex")}`;
      createdTenantSlugs.push(slug);
      return {
        run: () =>
          createTenantFullAction(
            idleActionResult,
            form({
              name: "Empresa SEG8",
              legalName: "Empresa SEG8 S.A.",
              slug,
              planCode: "STARTER",
              ownerName: "Persona Dueña",
              ownerEmail: `duena-${slug}@zz-db.local`,
            }),
          ),
        applied: async () => (await db.tenant.count({ where: { slug } })) === 1,
      };
    },
  },
  {
    name: "saveIntegrationConfigAction (credenciales de una integración)",
    actor: owner,
    arrange: async () => {
      await db.tenantIntegration.deleteMany({ where: { tenantId: tenant.id } });
      return {
        run: () => saveIntegrationConfigAction(tenant.slug, idleActionResult, form({ connectorType: "GPS" })),
        applied: async () => (await db.tenantIntegration.count({ where: { tenantId: tenant.id } })) === 1,
      };
    },
  },
  {
    name: "toggleIntegrationAction (activa una integración)",
    actor: owner,
    arrange: async () => {
      const row = await gpsIntegration(false);
      return {
        run: () => toggleIntegrationAction(idleActionResult, form({ tenantSlug: tenant.slug, integrationId: row.id })),
        applied: async () => (await db.tenantIntegration.findUniqueOrThrow({ where: { id: row.id } })).enabled,
      };
    },
  },
  {
    name: "setExternalAiConsentAction (permite enviar datos a un tercero)",
    actor: owner,
    arrange: async () => {
      await aiSetting({ enabled: true, config: {} });
      return {
        run: () => setExternalAiConsentAction(idleActionResult, form({ tenantSlug: tenant.slug, grant: "yes", understood: "on" })),
        applied: async () =>
          JSON.stringify((await db.tenantAiSetting.findUniqueOrThrow({ where: { tenantId: tenant.id } })).config).includes("grantedAt"),
      };
    },
  },
  {
    name: "toggleAiSettingAction (reanuda el envío ya permitido)",
    actor: owner,
    arrange: async () => {
      await aiSetting({ enabled: false, config: consentConfig });
      return {
        run: () => toggleAiSettingAction(idleActionResult, form({ tenantSlug: tenant.slug })),
        applied: async () => (await db.tenantAiSetting.findUniqueOrThrow({ where: { tenantId: tenant.id } })).enabled,
      };
    },
  },
  {
    name: "voidFinancialEntryAction (anula una línea)",
    actor: () => member("TENANT_ADMIN"),
    arrange: async () => {
      const target = await trip();
      const line = await db.tripFinancialEntry.create({
        data: { tenantId: tenant.id, tripId: target.id, kind: "INGRESO", category: "TARIFA_BASE", amount: "100" },
      });
      return {
        run: () => voidFinancialEntryAction(tenant.slug, line.id, idleActionResult, form({ reason: "Monto mal escrito" })),
        applied: async () => (await db.tripFinancialEntry.findUniqueOrThrow({ where: { id: line.id } })).voidedAt !== null,
      };
    },
  },
  {
    name: "annulBillingMarkAction (anula un facturado)",
    actor: owner,
    arrange: async () => {
      const target = await trip("CLOSED");
      await db.tripBillingMark.create({ data: { tenantId: tenant.id, tripId: target.id, amountMinor: 1000 } });
      return {
        run: () => annulBillingMarkAction(tenant.slug, target.id, idleActionResult, form({ reason: "Factura equivocada" })),
        applied: async () => (await db.tripBillingMark.count({ where: { tripId: target.id } })) === 0,
      };
    },
  },
  {
    name: "transitionTripAction a CANCELLED (anula un viaje)",
    actor: () => member("DISPATCHER"),
    arrange: async () => {
      const target = await trip();
      return {
        run: () =>
          transitionTripAction(tenant.slug, idleActionResult, form({ tripId: target.id, nextStatus: "CANCELLED", reason: "El cliente desistió" })),
        applied: async () => (await db.trip.findUniqueOrThrow({ where: { id: target.id } })).status === "CANCELLED",
      };
    },
  },
  {
    name: "transitionMaintenanceOrderAction cancel (anula una orden y libera el equipo)",
    actor: () => member("OPERATIONS_MANAGER"),
    arrange: async () => {
      const order = await db.maintenanceOrder.create({
        data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: `ZZ-${next()}`, type: "PREVENTIVO", description: "Frenos" },
      });
      return {
        run: () => transitionMaintenanceOrderAction(tenant.slug, idleActionResult, form({ orderId: order.id, action: "cancel" })),
        applied: async () => (await db.maintenanceOrder.findUniqueOrThrow({ where: { id: order.id } })).status === "CANCELADO",
      };
    },
  },
  {
    name: "activateMfaAction (añade un segundo factor, que luego serviría para confirmar)",
    actor: () => member("DISPATCHER"),
    refusal: { error: expect.stringContaining("confirme que es usted") },
    arrange: async (actor) => {
      actAs(actor);
      const setup = await db.userMfaSecret.findUnique({ where: { userId: actor.userId } });
      const secret = generateTotpSecret();
      if (!setup) {
        const { encrypted, iv, authTag } = encryptSecret(secret);
        await db.userMfaSecret.create({ data: { userId: actor.userId, encryptedSecret: encrypted, iv, authTag } });
      }
      const code = new TOTP({ secret, algorithm: "SHA1", digits: 6, period: 30 }).generate();
      return {
        run: () => activateMfaAction(null, form({ code })),
        applied: async () => (await db.userMfaSecret.findUniqueOrThrow({ where: { userId: actor.userId } })).verified,
      };
    },
  },
];

beforeAll(async () => {
  process.env.NEXT_PUBLIC_APP_URL = RP.origin;
  process.env.AI_EXTERNAL_LEGAL_REVIEW = "approved";
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  passwordHash = await hashPassword(password);
});

beforeEach(() => {
  currentSession.token = "";
});

afterAll(async () => {
  for (const [key, value] of [
    ["NEXT_PUBLIC_APP_URL", previousEnv.appUrl],
    ["AI_EXTERNAL_LEGAL_REVIEW", previousEnv.aiReview],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const slug of createdTenantSlugs) {
    const row = await db.tenant.findUnique({ where: { slug } });
    if (row) await destroyTestTenant(db, row.id);
  }
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await db.user.deleteMany({ where: { email: { endsWith: "@zz-db.local" } } });
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

const asksIdentity = { status: "error", reauth: expect.any(Object) };

describe("sin confirmar la identidad, el servidor rechaza la acción y no cambia nada", () => {
  it.each(GATED)("$name", async ({ actor, arrange, refusal }) => {
    const who = await actor();
    const { run, applied } = await arrange(who);
    actAs(who);

    const refused = await outcome(run());
    expect(await applied()).toBe(false);
    const fallback = refused && typeof refused === "object" && "ok" in refused ? { ok: false, reauth: expect.any(Object) } : asksIdentity;
    expect(refused).toMatchObject(refusal ?? fallback);

    await confirm(who);
    await outcome(run());
    expect(await applied()).toBe(true);
  });
});

describe("la confirmación vale 15 minutos y solo en su sesión", () => {
  async function voiding(who: Member) {
    const target = await trip();
    const line = await db.tripFinancialEntry.create({
      data: { tenantId: tenant.id, tripId: target.id, kind: "INGRESO", category: "TARIFA_BASE", amount: "100" },
    });
    actAs(who);
    await outcome(voidFinancialEntryAction(tenant.slug, line.id, idleActionResult, form({ reason: "Monto mal escrito" })));
    return (await db.tripFinancialEntry.findUniqueOrThrow({ where: { id: line.id } })).voidedAt !== null;
  }

  it("a los 14 minutos sirve; a los 16, no", async () => {
    const fresh = await member("TENANT_ADMIN");
    await confirm(fresh, 14);
    expect(await voiding(fresh)).toBe(true);

    const stale = await member("TENANT_ADMIN");
    await confirm(stale, 16);
    expect(await voiding(stale)).toBe(false);
  });

  it("la de otra sesión de la misma cuenta no sirve", async () => {
    const who = await member("TENANT_ADMIN");
    await confirm(who);
    const token = randomBytes(24).toString("base64url");
    await db.session.create({
      data: {
        userId: who.userId,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    expect(await voiding({ userId: who.userId, token })).toBe(false);
  });
});

describe("la confirmación no abre nada de otra empresa", () => {
  it("quien no es de la empresa sale redirigido, con o sin confirmación, y no se le pide identidad", async () => {
    const outsider = await member("TENANT_OWNER", { in: other });
    const target = await member("DISPATCHER");
    const row = await db.tenantMembership.findFirstOrThrow({ where: { userId: target.userId } });
    for (const confirmed of [false, true]) {
      if (confirmed) await confirm(outsider);
      actAs(outsider);
      const result = await outcome(updateTenantUserAction(tenant.slug, row.id, idleActionResult, form({ name: "X Y", role: "DRIVER", active: "on" })));
      expect(result).toContain("REDIRECT:");
    }
    expect(await db.tenantMembership.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ role: "DISPATCHER", active: true });
  });

  it("con la identidad confirmada, un id de otra empresa sigue sin existir", async () => {
    const mine = await member("TENANT_OWNER");
    await confirm(mine);
    const theirs = await member("DISPATCHER", { in: other });
    const row = await db.tenantMembership.findFirstOrThrow({ where: { userId: theirs.userId } });
    actAs(mine);
    expect(await outcome(toggleMembershipAction(idleActionResult, form({ tenantSlug: tenant.slug, membershipId: row.id })))).toMatchObject({
      status: "error",
      message: "El usuario no existe en su empresa.",
    });
    expect((await db.tenantMembership.findUniqueOrThrow({ where: { id: row.id } })).active).toBe(true);
  });
});

describe("cortar un acceso o seguir el viaje no pide identidad", () => {
  it("apagar una integración, retirar el permiso de IA, revocar un enlace o una invitación", async () => {
    const who = await member("TENANT_OWNER");
    actAs(who);

    const integration = await gpsIntegration(true);
    await toggleIntegrationAction(idleActionResult, form({ tenantSlug: tenant.slug, integrationId: integration.id }));
    expect((await db.tenantIntegration.findUniqueOrThrow({ where: { id: integration.id } })).enabled).toBe(false);

    await aiSetting({ enabled: true, config: consentConfig });
    await setExternalAiConsentAction(idleActionResult, form({ tenantSlug: tenant.slug, grant: "no" }));
    await toggleAiSettingAction(idleActionResult, form({ tenantSlug: tenant.slug }));
    const setting = await db.tenantAiSetting.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(setting.enabled).toBe(false);
    expect(JSON.stringify(setting.config)).not.toContain("grantedAt");
    // Encender el motor sin permiso de terceros no envía nada fuera: tampoco lo pide.
    await toggleAiSettingAction(idleActionResult, form({ tenantSlug: tenant.slug }));
    expect((await db.tenantAiSetting.findUniqueOrThrow({ where: { tenantId: tenant.id } })).enabled).toBe(true);

    const target = await trip();
    const link = await db.trackingLink.create({
      data: {
        tenantId: tenant.id,
        tripId: target.id,
        tokenHash: `zz-${randomBytes(8).toString("hex")}`,
        createdById: who.userId,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    expect(await revokeTrackingLinkAction(tenant.slug, idleActionResult, form({ linkId: link.id }))).toMatchObject({ status: "success" });

    const invitation = await db.userInvitation.create({
      data: {
        tenantId: tenant.id,
        email: `revocar-${next()}@zz-db.local`,
        role: "DRIVER",
        tokenHash: `zz-${randomBytes(8).toString("hex")}`,
        expiresAt: new Date(Date.now() + 3_600_000),
        invitedById: who.userId,
      },
    });
    expect(await revokeInvitation(tenant.slug, invitation.id)).toEqual({ ok: true });
  });

  it("los demás pasos del viaje y de la orden siguen igual", async () => {
    const who = await member("OPERATIONS_MANAGER");
    actAs(who);
    const order = await db.maintenanceOrder.create({
      data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: `ZZ-${next()}`, type: "PREVENTIVO", description: "Aceite" },
    });
    await outcome(transitionMaintenanceOrderAction(tenant.slug, idleActionResult, form({ orderId: order.id, action: "start" })));
    expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("EN_PROGRESO");

    const target = await trip();
    const result = await transitionTripAction(
      tenant.slug,
      idleActionResult,
      form({ tripId: target.id, nextStatus: "DELIVERY_FAILED", reason: "No aplica aún" }),
    );
    // Se rechaza por la máquina de estados, no por identidad.
    expect(result).toMatchObject({ status: "error" });
    expect(result).not.toHaveProperty("reauth");
  });
});

/** Cuenta con contraseña conocida, sin sesión. */
async function account(options: { totp?: string } = {}) {
  const user = await createTestUser(db, "acceso");
  userIds.push(user.id);
  await db.user.update({ where: { id: user.id }, data: { passwordHash } });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: "OPERATIONS_MANAGER" } });
  if (options.totp) {
    const { encrypted, iv, authTag } = encryptSecret(options.totp);
    await db.userMfaSecret.create({ data: { userId: user.id, encryptedSecret: encrypted, iv, authTag, verified: true } });
  }
  return user;
}

const codeFor = (secret: string, stepOffset = 0) =>
  new TOTP({ secret, algorithm: "SHA1", digits: 6, period: 30 }).generate({ timestamp: Date.now() + stepOffset * 30_000 });

/** Intenta cancelar un viaje nuevo con la sesión de la cookie (lo puede hacer quien opera, sin segundo factor). */
async function cancelTrip() {
  const target = await trip();
  const result = await outcome(
    transitionTripAction(tenant.slug, idleActionResult, form({ tripId: target.id, nextStatus: "CANCELLED", reason: "El cliente desistió" })),
  );
  const cancelled = (await db.trip.findUniqueOrThrow({ where: { id: target.id } })).status === "CANCELLED";
  return { result, cancelled };
}

/** ¿La sesión de la cookie puede hacer ya una acción delicada? */
const canCancel = async () => (await cancelTrip()).cancelled;

/** Deja una sesión completa SIN confirmación reciente, como la de quien lleva rato trabajando. */
async function staleSession(userId: string) {
  const token = randomBytes(24).toString("base64url");
  await db.session.create({
    data: {
      userId,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3_600_000),
      authLevel: "MFA_VERIFIED",
    },
  });
  currentSession.token = token;
}

describe("quien acaba de entrar no tiene que repetir nada", () => {
  it("con contraseña sola", async () => {
    const user = await account();
    expect(await signIn(user.email, password)).toEqual({ ok: true, mfaRequired: false });
    expect(await canCancel()).toBe(true);
  });

  it("con código: confirma al completar el segundo factor, no antes", async () => {
    const secret = generateTotpSecret();
    const user = await account({ totp: secret });
    expect(await signIn(user.email, password)).toEqual({ ok: true, mfaRequired: true });
    expect(await db.mfaChallenge.count({ where: { userId: user.id, completedAt: { not: null } } })).toBe(0);
    expect(await outcome(verifyMfaLoginAction(null, form({ code: codeFor(secret) })))).toContain("REDIRECT:");
    expect(await canCancel()).toBe(true);
  });

  it("con un código de recuperación (teléfono perdido)", async () => {
    const user = await account({ totp: generateTotpSecret() });
    await db.mfaRecoveryCode.create({ data: { userId: user.id, codeHash: hashRecoveryCode("zzzzz-recup-1") } });
    await signIn(user.email, password);
    await outcome(verifyMfaLoginAction(null, form({ code: "zzzzz-recup-1", useRecovery: "true" })));
    expect(await canCancel()).toBe(true);
  });

  it("el formulario de acceso usa el mismo camino", async () => {
    const user = await account();
    expect(await outcome(loginAction(null, form({ email: user.email, password })))).toContain("REDIRECT:");
    expect(await canCancel()).toBe(true);
  });
});

describe("volver a confirmar (requireRecentMfaOrPasswordAction)", () => {
  const confirmWith = (values: Record<string, string>) => requireRecentMfaOrPasswordAction(null, form(values));

  it("sin segundo factor: con la contraseña, y una equivocada no sirve", async () => {
    const user = await account();
    await staleSession(user.id);
    expect(await confirmWith({ password: "no-es-esta" })).toEqual({ error: "Contraseña incorrecta." });
    expect(await canCancel()).toBe(false);
    expect(await confirmWith({ password })).toEqual({ ok: true });
    expect(await canCancel()).toBe(true);
  });

  it("con segundo factor la contraseña no basta; el código sí", async () => {
    const secret = generateTotpSecret();
    const user = await account({ totp: secret });
    await staleSession(user.id);
    expect(await confirmWith({ password })).toHaveProperty("error");
    expect(await canCancel()).toBe(false);
    expect(await confirmWith({ code: codeFor(secret) })).toEqual({ ok: true });
    expect(await canCancel()).toBe(true);
  });

  it("un código ya usado lo dice claro y el siguiente sirve", async () => {
    const secret = generateTotpSecret();
    const user = await account({ totp: secret });
    await staleSession(user.id);
    const used = codeFor(secret);
    expect(await confirmWith({ code: used })).toEqual({ ok: true });
    await staleSession(user.id);
    expect(await confirmWith({ code: used })).toEqual({
      error: "Código incorrecto o ya usado. Espere el siguiente (hasta 30 segundos) e intente de nuevo.",
    });
    expect(await confirmWith({ code: codeFor(secret, 1) })).toEqual({ ok: true });
  });

  it("con un código de recuperación, que se gasta", async () => {
    const user = await account({ totp: generateTotpSecret() });
    await db.mfaRecoveryCode.create({ data: { userId: user.id, codeHash: hashRecoveryCode("zzzzz-recup-2") } });
    await staleSession(user.id);
    expect(await confirmWith({ code: "zzzzz-recup-2" })).toEqual({ ok: true });
    await staleSession(user.id);
    expect(await confirmWith({ code: "zzzzz-recup-2" })).toHaveProperty("error");
  });

  it("con huella o llave", async () => {
    const user = await account({ totp: generateTotpSecret() });
    await staleSession(user.id);
    const sessionId = await sessionIdOf(currentSession.token);
    const authenticator = softAuthenticator(RP);
    const started = await startPasskeyRegistration({ userId: user.id, sessionId, userName: user.email });
    if (!started.ok) throw new Error(started.error);
    await finishPasskeyRegistration({ userId: user.id, sessionId, name: "Llave", response: authenticator.register(started.options.challenge) });

    // La acción delicada ofrece la llave.
    expect((await cancelTrip()).result).toMatchObject({ reauth: { mfa: true, passkey: true } });

    const begin = await beginPasskeyReauthAction();
    if (!begin.ok) throw new Error(begin.message);
    const response = authenticator.assert(begin.options.challenge, 1);
    expect(await finishPasskeyReauthAction(response)).toEqual({ ok: true });
    expect(await canCancel()).toBe(true);
    // La misma firma no confirma otra sesión.
    await staleSession(user.id);
    await beginPasskeyReauthAction();
    expect(await finishPasskeyReauthAction(response)).toHaveProperty("message");
    expect(await canCancel()).toBe(false);
  });

  it("con el segundo factor a medias no hay nada que confirmar", async () => {
    const user = await account({ totp: generateTotpSecret() });
    await signIn(user.email, password);
    expect(await outcome(confirmWith({ password }))).toBe("REDIRECT:/mfa/verify");
    expect(await outcome(beginPasskeyReauthAction())).toBe("REDIRECT:/mfa/verify");
  });

  it("los intentos tienen tope", async () => {
    const user = await account();
    await staleSession(user.id);
    let last: unknown;
    for (let i = 0; i < 11; i += 1) last = await confirmWith({ password: "no-es-esta" });
    expect(last).toEqual({ error: "Demasiados intentos. Espere unos minutos." });
    expect(await confirmWith({ password })).toHaveProperty("error");
  });
});

describe("activar el segundo factor", () => {
  it("con la sesión recién abierta se activa sin preguntar más", async () => {
    const user = await account();
    await signIn(user.email, password);
    const setup = await setupMfaAction();
    if (!("secret" in setup) || !setup.secret) throw new Error("sin secreto");
    expect(await activateMfaAction(null, form({ code: codeFor(setup.secret) }))).toHaveProperty("recoveryCodes");
  });
});

describe("purga de constancias viejas", () => {
  it("borra las de hace más de un día y conserva las que todavía pueden contar", async () => {
    const who = await member("TENANT_ADMIN");
    const sessionId = await sessionIdOf(who.token);
    const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000);
    const row = (data: { createdAt: Date; expiresAt: Date; completedAt: Date | null }) =>
      db.mfaChallenge.create({ data: { userId: who.userId, sessionId, purpose: "reauth", ...data } });
    const oldDone = await row({ createdAt: at(30), expiresAt: at(30), completedAt: at(30) });
    const oldPending = await row({ createdAt: at(30), expiresAt: at(29), completedAt: null });
    const fresh = await row({ createdAt: at(0), expiresAt: at(0), completedAt: at(0) });
    const today = await row({ createdAt: at(23), expiresAt: at(23), completedAt: at(23) });
    // Un desafío antiguo completado hace poco sigue siendo una constancia vigente.
    const lateDone = await row({ createdAt: at(30), expiresAt: at(30), completedAt: at(0) });

    const summary = await pruneExpiredRecords();

    expect(summary.mfaChallenges).toBeGreaterThanOrEqual(2);
    const left = await db.mfaChallenge.findMany({ where: { userId: who.userId }, select: { id: true } });
    expect(left.map((r) => r.id).sort()).toEqual([fresh.id, today.id, lateDone.id].sort());
    expect(left.map((r) => r.id)).not.toContain(oldDone.id);
    expect(left.map((r) => r.id)).not.toContain(oldPending.id);
  });
});
