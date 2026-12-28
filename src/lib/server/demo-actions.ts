"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma";
import { isLocalEnv } from "@/lib/app-env";
import { DEMO_TENANT_SLUG } from "@/lib/demo-tenant";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { hashPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

/**
 * Las acciones demo crean y borran datos de demostracion: solo existen en el perfil `local`.
 * En staging y produccion se niegan, aunque las invoque un PLATFORM_SUPER_ADMIN (F8, F5).
 */
const LOCAL_ONLY = "Las acciones demo solo están disponibles con APP_ENV=local.";

/**
 * Lo que las dos acciones necesitan antes de escribir. La contraseña de los usuarios demo nunca es un literal del
 * repositorio (es público): se toma de `DEMO_TENANT_PASSWORD` en `.env.local`.
 */
async function prepareDemo() {
  const password = process.env.DEMO_TENANT_PASSWORD ?? "";
  if (password.length < 12) {
    return { refusal: actionError("Defina DEMO_TENANT_PASSWORD (mínimo 12 caracteres) en .env.local para crear la empresa de demostración.") };
  }
  const plan = await getDb().tenantPlan.findFirst({ where: { code: "DEMO" }, select: { id: true } });
  if (!plan) return { refusal: actionError("Plan DEMO no encontrado. Ejecute la migracion primero.") };
  return { planId: plan.id, passwordHash: await hashPassword(password) };
}

/** Todo o nada: `id` permite que el reinicio conserve la dirección de la empresa. */
async function createDemoData(tx: Prisma.TransactionClient, { id, planId, passwordHash }: { id?: string; planId: string; passwordHash: string }) {
  const tenant = await tx.tenant.create({
    data: {
      id,
      name: "Demo Logistics Co.",
      legalName: "Demo Logistics S.A.",
      slug: DEMO_TENANT_SLUG,
      planId,
      isDemo: true,
      country: "PA",
      currency: "USD",
      contactName: "Carlos Demo",
      contactEmail: "demo@nci.local",
      contactPhone: "+507-000-0000",
      internalNotes: "Empresa de demostración. Datos ficticios para evaluación del sistema.",
      activatedAt: new Date(),
    },
  });

  await tx.tenantBranding.create({
    data: {
      tenantId: tenant.id,
      wordmark: "Demo Logistics",
      primary: "#1e40af",
      secondary: "#3b82f6",
      accent: "#f59e0b",
      footerText: "Demostración — NCI Automation",
      supportMail: "soporte@demo.nci.local",
    },
  });

  await tx.tenantSettings.create({
    data: {
      tenantId: tenant.id,
      timezone: "America/Panama",
      locale: "es-PA",
      dateFormat: "dd/MM/yyyy",
    },
  });

  const demoOwner = await tx.user.create({
    data: {
      email: "owner@demo.nci.local",
      name: "Ana Gerente",
      passwordHash,
    },
  });
  await tx.tenantMembership.create({
    data: { tenantId: tenant.id, userId: demoOwner.id, role: "TENANT_OWNER" },
  });

  const demoAdmin = await tx.user.create({
    data: {
      email: "admin@demo.nci.local",
      name: "Roberto Administrador",
      passwordHash,
    },
  });
  await tx.tenantMembership.create({
    data: { tenantId: tenant.id, userId: demoAdmin.id, role: "TENANT_ADMIN" },
  });

  const demoDispatcher = await tx.user.create({
    data: {
      email: "dispatch@demo.nci.local",
      name: "Maria Despachadora",
      passwordHash,
    },
  });
  await tx.tenantMembership.create({
    data: { tenantId: tenant.id, userId: demoDispatcher.id, role: "DISPATCHER" },
  });

  const demoDriverUser = await tx.user.create({
    data: {
      email: "driver@demo.nci.local",
      name: "Pedro Conductor",
      passwordHash,
    },
  });
  await tx.tenantMembership.create({
    data: { tenantId: tenant.id, userId: demoDriverUser.id, role: "DRIVER" },
  });

  const driver1 = await tx.driver.create({
    data: {
      tenantId: tenant.id,
      userId: demoDriverUser.id,
      code: "DRV-001",
      name: "Pedro Conductor",
      phone: "+507-600-0001",
      license: "LIC-001-DEMO",
      status: "AVAILABLE",
    },
  });

  const driver2 = await tx.driver.create({
    data: {
      tenantId: tenant.id,
      code: "DRV-002",
      name: "Luis Rutas",
      phone: "+507-600-0002",
      license: "LIC-002-DEMO",
      status: "AVAILABLE",
    },
  });

  const vehicle1 = await tx.vehicle.create({
    data: {
      tenantId: tenant.id,
      code: "VH-001",
      plate: "DEMO-001",
      type: "CAMION",
      status: "AVAILABLE",
    },
  });

  const vehicle2 = await tx.vehicle.create({
    data: {
      tenantId: tenant.id,
      code: "VH-002",
      plate: "DEMO-002",
      type: "FURGON",
      status: "AVAILABLE",
    },
  });

  const customer1 = await tx.customerAccount.create({
    data: {
      tenantId: tenant.id,
      code: "CLI-001",
      name: "Distribuidora Demo S.A.",
    },
  });

  const customer2 = await tx.customerAccount.create({
    data: {
      tenantId: tenant.id,
      code: "CLI-002",
      name: "Importadora Ejemplo",
    },
  });

  const serviceType1 = await tx.serviceType.create({
    data: {
      tenantId: tenant.id,
      code: "CARGA-GENERAL",
      name: "Carga General",
    },
  });

  const serviceType2 = await tx.serviceType.create({
    data: {
      tenantId: tenant.id,
      code: "MUDANZA",
      name: "Servicio de Mudanza",
    },
  });

  await tx.location.createMany({
    data: [
      { tenantId: tenant.id, name: "Bodega Central", address: "Zona Libre de Colon", latitude: 9.359, longitude: -79.901 },
      { tenantId: tenant.id, name: "Puerto Balboa", address: "Ciudad de Panama", latitude: 8.954, longitude: -79.564 },
      { tenantId: tenant.id, name: "Almacen Sur", address: "Via Tocumen", latitude: 9.073, longitude: -79.383 },
    ],
  });

  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86400000);
  const nextWeek = new Date(now.getTime() + 7 * 86400000);

  await tx.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customer1.id,
      serviceTypeId: serviceType1.id,
      vehicleId: vehicle1.id,
      driverId: driver1.id,
      reference: "TRIP-DEMO-001",
      status: "IN_TRANSIT",
      origin: "Bodega Central, Colon",
      destination: "Puerto Balboa, Panama",
      scheduledAt: now,
      customerVisibleStatus: "20 pallets de carga general",
    },
  });

  await tx.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customer2.id,
      serviceTypeId: serviceType2.id,
      vehicleId: vehicle2.id,
      driverId: driver2.id,
      reference: "TRIP-DEMO-002",
      status: "REQUESTED",
      origin: "Almacen Sur, Via Tocumen",
      destination: "Bodega Central, Colon",
      scheduledAt: tomorrow,
      customerVisibleStatus: "Mudanza empresarial 15 m3",
    },
  });

  await tx.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customer1.id,
      serviceTypeId: serviceType1.id,
      reference: "TRIP-DEMO-003",
      status: "REQUESTED",
      origin: "Puerto Balboa, Panama",
      destination: "Almacen Sur, Via Tocumen",
      scheduledAt: nextWeek,
      customerVisibleStatus: "Container 40ft importación",
    },
  });

  await tx.tenantAiSetting.create({
    data: { tenantId: tenant.id, enabled: true },
  });

  return tenant.id;
}

async function deleteDemoData(tx: Prisma.TransactionClient, tenantId: string) {
  // Sin clave foránea a `tenants`: no caen solas al borrar la empresa.
  await tx.operationalAlert.deleteMany({ where: { tenantId } });
  await tx.attachmentReceipt.deleteMany({ where: { tenantId } });
  await tx.aiInsightEvent.deleteMany({ where: { tenantId } });
  await tx.aiRecommendation.deleteMany({ where: { tenantId } });
  await tx.tenantAiSetting.deleteMany({ where: { tenantId } });
  await tx.feedbackComment.deleteMany({ where: { feedback: { tenantId } } });
  await tx.tenantFeedback.deleteMany({ where: { tenantId } });
  await tx.integrationEvent.deleteMany({ where: { tenantIntegration: { tenantId } } });
  await tx.integrationCredential.deleteMany({ where: { tenantIntegration: { tenantId } } });
  await tx.tenantIntegration.deleteMany({ where: { tenantId } });
  await tx.tripAssignment.deleteMany({ where: { tenantId } });
  await tx.incident.deleteMany({ where: { tenantId } });
  await tx.trip.deleteMany({ where: { tenantId } });
  await tx.serviceRequest.deleteMany({ where: { tenantId } });
  await tx.serviceType.deleteMany({ where: { tenantId } });
  await tx.location.deleteMany({ where: { tenantId } });
  await tx.document.deleteMany({ where: { tenantId } });
  await tx.notificationDelivery.deleteMany({ where: { tenantId } });
  await tx.offlineCommandReceipt.deleteMany({ where: { tenantId } });
  await tx.fileAttachment.deleteMany({ where: { tenantId } });
  await tx.customerContact.deleteMany({ where: { tenantId } });
  await tx.customerMembership.deleteMany({ where: { tenantId } });
  await tx.customerAccount.deleteMany({ where: { tenantId } });
  await tx.driver.deleteMany({ where: { tenantId } });
  await tx.vehicle.deleteMany({ where: { tenantId } });
  await tx.equipment.deleteMany({ where: { tenantId } });
  await tx.userInvitation.deleteMany({ where: { tenantId } });

  const memberUserIds = await tx.tenantMembership.findMany({
    where: { tenantId },
    select: { userId: true },
  });
  await tx.tenantMembership.deleteMany({ where: { tenantId } });

  for (const { userId } of memberUserIds) {
    const otherMemberships = await tx.tenantMembership.count({ where: { userId } });
    const portalAccesses = await tx.customerMembership.count({ where: { userId } });
    if (otherMemberships === 0 && portalAccesses === 0) {
      const u = await tx.user.findUnique({ where: { id: userId }, select: { platformRole: true } });
      if (!u?.platformRole) {
        await tx.session.deleteMany({ where: { userId } });
        await tx.user.delete({ where: { id: userId } });
      }
    }
  }

  await tx.tenantBranding.deleteMany({ where: { tenantId } });
  await tx.tenantSettings.deleteMany({ where: { tenantId } });
  await tx.tenantFeature.deleteMany({ where: { tenantId } });
  await tx.webhookDelivery.deleteMany({ where: { webhookEndpoint: { tenantId } } });
  await tx.tenantWebhookEndpoint.deleteMany({ where: { tenantId } });
  await tx.auditLog.deleteMany({ where: { tenantId } });
  await tx.tenantSupportSession.deleteMany({ where: { tenantId } });
  await tx.tenant.delete({ where: { id: tenantId } });
}

const SUMMARY = { slug: DEMO_TENANT_SLUG, users: 4, drivers: 2, vehicles: 2, customers: 2, trips: 3, locations: 3 };
const ACCOUNTS = "Cuentas: owner@, admin@, dispatch@ y driver@demo.nci.local, con la contraseña de DEMO_TENANT_PASSWORD.";

function revalidateDemo() {
  revalidatePath("/platform/tenants");
  revalidatePath(`/t/${DEMO_TENANT_SLUG}/admin`);
}

export async function seedDemoTenantAction(_previous: ActionResult, _formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  if (!isLocalEnv()) return actionError(LOCAL_ONLY);
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const demo = await prepareDemo();
  if (demo.refusal) return demo.refusal;
  const db = getDb();

  const existing = await db.tenant.findUnique({ where: { slug: DEMO_TENANT_SLUG }, select: { id: true } });
  if (existing) return actionError(`La empresa de demostración "${DEMO_TENANT_SLUG}" ya existe. Use la opción de reiniciar.`);

  await db.$transaction(
    async (tx) => {
      const tenantId = await createDemoData(tx, demo);
      await audit({
        tenantId,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "demo.seed",
        entity: "Tenant",
        entityId: tenantId,
        after: SUMMARY,
      }, tx);
    },
    { timeout: 60_000 },
  );

  revalidateDemo();
  return actionOk(`Demostración creada. ${ACCOUNTS}`);
}

/** Borra la empresa `demo-logistics` y la vuelve a crear. No recibe ningún id del navegador. */
export async function resetDemoTenantAction(_previous: ActionResult, _formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  if (!isLocalEnv()) return actionError(LOCAL_ONLY);
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const demo = await prepareDemo();
  if (demo.refusal) return demo.refusal;
  const db = getDb();

  const tenant = await db.tenant.findUnique({ where: { slug: DEMO_TENANT_SLUG }, select: { id: true, isDemo: true } });
  if (!tenant) return actionError("La demostración todavía no existe. Créela primero.");
  if (!tenant.isDemo) return actionError("Solo se pueden reiniciar empresas de demostración.");

  await db.$transaction(
    async (tx) => {
      await deleteDemoData(tx, tenant.id);
      await createDemoData(tx, { ...demo, id: tenant.id });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: user.platformRole,
        action: "demo.reset",
        entity: "Tenant",
        entityId: tenant.id,
        after: SUMMARY,
      }, tx);
    },
    { timeout: 60_000 },
  );

  revalidateDemo();
  return actionOk(`Demostración reiniciada. ${ACCOUNTS}`);
}
