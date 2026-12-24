import { config } from "dotenv";
import { PrismaClient } from "../src/generated/prisma";
import { getAppEnv } from "../src/lib/app-env";
import { hashPassword } from "../src/lib/server/crypto";
import { getDb } from "../src/lib/server/db";
import { encryptSecret } from "../src/lib/server/mfa-crypto";
import { guardDbTarget } from "../scripts/lib/db-target";
import { upsertTenantPlans } from "./plans";

// Precedencia: variables exportadas > .env.local > .env (dotenv no pisa lo ya definido).
config({ path: ".env.local" });
config({ path: ".env" });

const prisma = new PrismaClient();

function demoUuid(seed: string, suffix: string) {
  return `${seed.slice(0, 8)}-${suffix}`;
}

const credentials = [
  ["platform@nci.local", "NCIPlatform2026!", "Administrador Plataforma"],
  ["owner@panatruck.local", "PanatruckOwner2026!", "Owner Panatruck Demo"],
  ["operaciones@panatruck.local", "Operaciones2026!", "Operaciones Panatruck"],
  ["despacho@panatruck.local", "Despacho2026!", "Despacho Panatruck"],
  ["conductor1@panatruck.local", "Conductor2026!", "Conductor Panatruck"],
  ["cliente@clienteportuario.local", "Cliente2026!", "Cliente Portuario"],
  ["owner@translogistica.local", "TransLogistica2026!", "Owner TransLogistica"],
  ["cliente@distribuciones.local", "Distribuciones2026!", "Cliente Distribuciones"],
] as const;

/**
 * Secretos del seed por entorno (ADR-036). En APP_ENV=local se usan los valores
 * demo publicados en este repositorio. Fuera de local (staging en la nube) esos
 * valores son publicos, asi que se exigen por entorno y se rechazan los demo:
 * - SEED_PASSWORD: contraseña de todas las cuentas demo (>= 16 caracteres).
 * - SEED_TOTP_SECRET: secreto TOTP base32 de las cuentas con MFA (>= 32 caracteres).
 *
 * Ademas, con el perfil local el seed se niega a correr contra un host de base de datos
 * remoto salvo ALLOW_REMOTE_SEED=true (ver `scripts/lib/db-target.ts`).
 */
// Falla cerrado: un APP_ENV invalido lanza, y sin APP_ENV con NODE_ENV=production resuelve a production.
const APP_ENV = getAppEnv();
const LOCAL_TOTP_SECRET = "JBSWY3DPEHPK3PXP4567ABCDEFGHIJKL";

function requiredSeedSecret(name: string, minLength: number, pattern?: RegExp) {
  const value = process.env[name] ?? "";
  if (value.length < minLength || (pattern && !pattern.test(value)) || value === LOCAL_TOTP_SECRET) {
    throw new Error(`[seed] APP_ENV=${APP_ENV}: ${name} es obligatorio (minimo ${minLength} caracteres, distinto del valor demo).`);
  }
  return value;
}

// Se resuelven en main(), despues de las guardas de destino y de produccion, para que un
// bloqueo muestre su motivo antes que un "falta SEED_PASSWORD".
let seedPasswordOverride: string | null = null;
let seedTotpSecret = LOCAL_TOTP_SECRET;

async function user(email: string, password: string, name: string, platformRole?: "PLATFORM_SUPER_ADMIN") {
  password = seedPasswordOverride ?? password;
  return prisma.user.upsert({
    where: { email },
    update: { name, platformRole },
    create: {
      email,
      name,
      platformRole,
      passwordHash: await hashPassword(password),
    },
  });
}

async function main() {
  // Muestra el destino (host, puerto y base; nunca la contraseña) y se niega a sembrar el
  // perfil local contra un host remoto: publicaria las credenciales demo del repositorio.
  guardDbTarget("seed", "seed");

  // Guarda de producción: este seed crea tenants demo con contraseñas
  // conocidas y publicadas. NUNCA debe correr en producción salvo que se
  // fuerce explícitamente (por ejemplo, para bootstrapping controlado).
  if ((process.env.NODE_ENV === "production" || APP_ENV === "production") && process.env.ALLOW_PROD_SEED !== "true") {
    console.error(
      "\n[seed] BLOQUEADO: NODE_ENV=production.\n" +
        "Este seed crea tenants demo con contraseñas publicas y NO debe\n" +
        "ejecutarse en producción. Para el arranque de producción use\n" +
        "`pnpm prod:bootstrap` (planes + primer administrador de plataforma).\n" +
        "Si realmente necesita este seed, exporte ALLOW_PROD_SEED=true de\n" +
        "forma explicita.\n",
    );
    process.exit(1);
  }

  if (APP_ENV !== "local") {
    seedPasswordOverride = requiredSeedSecret("SEED_PASSWORD", 16);
    seedTotpSecret = requiredSeedSecret("SEED_TOTP_SECRET", 32, /^[A-Z2-7]+$/);
  }

  // Import diferido: varios módulos de la app leen el entorno al cargarse, y dotenv corre arriba.
  const { demoSignaturePng, ensureDemoDeliveryEvidence } = await import("../scripts/lib/demo-evidence");
  const demoSignature = await demoSignaturePng();
  const deliveries: { tenantId: string; tripId: string }[] = [];

  // Los planes viven en prisma/plans.ts, compartido con el bootstrap de produccion.
  const { STARTER: starter, PROFESSIONAL: professional } = await upsertTenantPlans(prisma);

  const users = Object.fromEntries(
    await Promise.all(credentials.map(async ([email, password, name]) => [email, await user(email, password, name)])),
  );
  await prisma.user.update({ where: { email: "platform@nci.local" }, data: { platformRole: "PLATFORM_SUPER_ADMIN" } });

  const mfaRequiredEmails = ["platform@nci.local", "owner@panatruck.local", "owner@translogistica.local"];
  for (const email of mfaRequiredEmails) {
    const u = users[email];
    const { encrypted, iv, authTag } = encryptSecret(seedTotpSecret);
    await prisma.userMfaSecret.upsert({
      where: { userId: u.id },
      update: { encryptedSecret: encrypted, iv, authTag, verified: true, verifiedAt: new Date() },
      create: {
        userId: u.id,
        encryptedSecret: encrypted,
        iv,
        authTag,
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        verified: true,
        verifiedAt: new Date(),
      },
    });
  }

  const tenants = [
    {
      name: "Panatruck Demo",
      legalName: "Panatruck Demo S.A.",
      slug: "panatruck-demo",
      planId: professional.id,
      primary: "#0f2d46",
      secondary: "#1d4ed8",
      accent: "#f97316",
      customers: ["Cliente Portuario Panama", "Aviacion del Istmo", "Industrias del Pacifico"],
      owner: "owner@panatruck.local",
      customerUser: "cliente@clienteportuario.local",
      driverUser: "conductor1@panatruck.local",
      tripCount: 10,
    },
    {
      name: "TransLogistica Demo",
      legalName: "TransLogistica Demo S.A.",
      slug: "translogistica-demo",
      planId: starter.id,
      primary: "#064e3b",
      secondary: "#0f766e",
      accent: "#2563eb",
      customers: ["Distribuciones Nacionales Demo", "Construcciones del Istmo Demo"],
      owner: "owner@translogistica.local",
      customerUser: "cliente@distribuciones.local",
      driverUser: "conductor1@panatruck.local",
      tripCount: 5,
    },
  ];

  for (const tenantInput of tenants) {
    const tenant = await prisma.tenant.upsert({
      where: { slug: tenantInput.slug },
      update: { name: tenantInput.name, legalName: tenantInput.legalName, planId: tenantInput.planId },
      create: {
        name: tenantInput.name,
        legalName: tenantInput.legalName,
        slug: tenantInput.slug,
        planId: tenantInput.planId,
        isDemo: true,
        status: "ACTIVE",
        subscriptionStatus: "TRIAL",
        activatedAt: new Date(),
        trialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    await prisma.tenantBranding.upsert({
      where: { tenantId: tenant.id },
      update: { wordmark: tenantInput.name, primary: tenantInput.primary, secondary: tenantInput.secondary, accent: tenantInput.accent },
      create: {
        tenantId: tenant.id,
        wordmark: tenantInput.name,
        primary: tenantInput.primary,
        secondary: tenantInput.secondary,
        accent: tenantInput.accent,
        supportMail: `soporte@${tenantInput.slug}.local`,
        footerText: "Tecnologia desarrollada por NCI Automation",
      },
    });
    await prisma.tenantSettings.upsert({ where: { tenantId: tenant.id }, update: {}, create: { tenantId: tenant.id } });
    for (const key of ["portal", "driver_app", "notifications", "reports", "branding", "integrations"]) {
      await prisma.tenantFeature.upsert({
        where: { tenantId_key: { tenantId: tenant.id, key } },
        update: { enabled: key !== "integrations" || tenantInput.slug === "panatruck-demo" },
        create: { tenantId: tenant.id, key, enabled: key !== "integrations" || tenantInput.slug === "panatruck-demo" },
      });
    }

    const tenantOwner = users[tenantInput.owner];
    await prisma.tenantMembership.upsert({
      where: { tenantId_userId_role: { tenantId: tenant.id, userId: tenantOwner.id, role: "TENANT_OWNER" } },
      update: { active: true },
      create: { tenantId: tenant.id, userId: tenantOwner.id, role: "TENANT_OWNER" },
    });
    if (tenantInput.slug === "panatruck-demo") {
      for (const [email, role] of [
        ["operaciones@panatruck.local", "OPERATIONS_MANAGER"],
        ["despacho@panatruck.local", "DISPATCHER"],
        ["conductor1@panatruck.local", "DRIVER"],
      ] as const) {
        await prisma.tenantMembership.upsert({
          where: { tenantId_userId_role: { tenantId: tenant.id, userId: users[email].id, role } },
          update: { active: true },
          create: { tenantId: tenant.id, userId: users[email].id, role },
        });
      }
    }

    const serviceTypes = [
      ["CONTAINER", "Transporte de contenedor"],
      ["FUEL", "Transporte de combustible"],
      ["SPECIAL", "Carga terrestre o especial"],
    ] as const;
    const createdTypes = [];
    for (const [code, name] of serviceTypes) {
      createdTypes.push(
        await prisma.serviceType.upsert({
          where: { tenantId_code: { tenantId: tenant.id, code } },
          update: { name, active: true, requiresContainerData: code === "CONTAINER" },
          create: { tenantId: tenant.id, code, name, optionalFields: {}, requiredDocs: ["orden", "evidencia"], requiresContainerData: code === "CONTAINER" },
        }),
      );
    }

    const customerAccounts = [];
    for (let index = 0; index < tenantInput.customers.length; index += 1) {
      const name = tenantInput.customers[index];
      const customer = await prisma.customerAccount.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: `CUST-${index + 1}` } },
        update: { name },
        create: { tenantId: tenant.id, code: `CUST-${index + 1}`, name },
      });
      customerAccounts.push(customer);
    }
    const customerUser = users[tenantInput.customerUser];
    await prisma.customerMembership.upsert({
      where: { customerAccountId_userId_role: { customerAccountId: customerAccounts[0].id, userId: customerUser.id, role: "CUSTOMER_ADMIN" } },
      update: { active: true },
      create: { tenantId: tenant.id, customerAccountId: customerAccounts[0].id, userId: customerUser.id, role: "CUSTOMER_ADMIN" },
    });

    for (let index = 1; index <= 5; index += 1) {
      await prisma.vehicle.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: `VH-${index}` } },
        update: {},
        create: { tenantId: tenant.id, code: `VH-${index}`, plate: `${tenantInput.slug.slice(0, 3).toUpperCase()}-${100 + index}`, type: index % 2 ? "Tracto camion" : "Camion rigido" },
      });
      await prisma.equipment.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: `EQ-${index}` } },
        update: {},
        create: { tenantId: tenant.id, code: `EQ-${index}`, type: index % 2 ? "Chasis portacontenedor" : "Tanque demo" },
      });
      const linkedUser = index === 1 && tenantInput.slug === "panatruck-demo" ? users["conductor1@panatruck.local"].id : undefined;
      await prisma.driver.upsert({
        where: { tenantId_code: { tenantId: tenant.id, code: `DR-${index}` } },
        update: { userId: linkedUser },
        create: {
          tenantId: tenant.id,
          userId: linkedUser,
          code: `DR-${index}`,
          name: `${tenantInput.name} Conductor ${index}`,
          phone: `+507 6000-00${index}`,
          license: `LIC-${tenantInput.slug}-${index}`,
          authorizations: ["CONTAINER", "FUEL", "SPECIAL"],
        },
      });
    }

    const vehicles = await prisma.vehicle.findMany({ where: { tenantId: tenant.id }, orderBy: { code: "asc" } });
    const equipment = await prisma.equipment.findMany({ where: { tenantId: tenant.id }, orderBy: { code: "asc" } });
    const drivers = await prisma.driver.findMany({ where: { tenantId: tenant.id }, orderBy: { code: "asc" } });
    const statuses = ["REQUESTED", "CONFIRMED", "ASSIGNED", "DRIVER_CONFIRMED", "IN_TRANSIT", "ARRIVED_AT_DESTINATION", "EVIDENCE_SUBMITTED", "CLOSED", "ASSIGNED", "IN_TRANSIT"] as const;

    for (let index = 1; index <= tenantInput.tripCount; index += 1) {
      const customer = customerAccounts[(index - 1) % customerAccounts.length];
      const type = createdTypes[(index - 1) % createdTypes.length];
      const status = statuses[(index - 1) % statuses.length];
      const request = await prisma.serviceRequest.upsert({
        where: { tenantId_reference: { tenantId: tenant.id, reference: `${tenant.slug.toUpperCase()}-SR-${String(index).padStart(4, "0")}` } },
        update: {},
        create: {
          tenantId: tenant.id,
          customerAccountId: customer.id,
          serviceTypeId: type.id,
          reference: `${tenant.slug.toUpperCase()}-SR-${String(index).padStart(4, "0")}`,
          status: "CONVERTED",
          origin: index % 2 ? "Manzanillo International Terminal" : "Bahia Las Minas",
          destination: index % 2 ? "Puerto de Balboa" : "Aeropuerto de Tocumen",
          requestedDate: new Date(Date.now() + index * 60 * 60 * 1000),
          cargoDetails: { demo: true, container: `NCIU${100000 + index}` },
        },
      });

      // Re-sembrar no devuelve a «Evidencia enviada» una entrega que ya se aprobó o rechazó en un ensayo.
      const reviewed =
        status === "EVIDENCE_SUBMITTED" &&
        (await prisma.proofOfDelivery.count({
          where: {
            tenantId: tenant.id,
            status: { not: "SUBMITTED" },
            trip: { reference: `${tenant.slug.toUpperCase()}-TR-${String(index).padStart(4, "0")}` },
          },
        })) > 0;

      const trip = await prisma.trip.upsert({
        where: { tenantId_reference: { tenantId: tenant.id, reference: `${tenant.slug.toUpperCase()}-TR-${String(index).padStart(4, "0")}` } },
        update: reviewed
          ? {}
          : {
              status,
              customerVisibleStatus: status === "CLOSED" ? "Servicio cerrado" : status === "IN_TRANSIT" ? "En tránsito" : "Servicio confirmado",
            },
        create: {
          tenantId: tenant.id,
          customerAccountId: customer.id,
          serviceRequestId: request.id,
          serviceTypeId: type.id,
          vehicleId: vehicles[(index - 1) % vehicles.length].id,
          equipmentId: equipment[(index - 1) % equipment.length].id,
          driverId: drivers[(index - 1) % drivers.length].id,
          reference: `${tenant.slug.toUpperCase()}-TR-${String(index).padStart(4, "0")}`,
          status,
          origin: request.origin,
          destination: request.destination,
          scheduledAt: request.requestedDate,
          eta: new Date(request.requestedDate.getTime() + 4 * 60 * 60 * 1000),
          routePoints: [
            { label: request.origin, lat: 9.36, lng: -79.88 },
            { label: "Las Cumbres", lat: 9.09, lng: -79.54 },
            { label: request.destination, lat: 8.95, lng: -79.56 },
          ],
          simulationStartedAt: status === "IN_TRANSIT" ? new Date(Date.now() - 30 * 60 * 1000) : null,
          expectedDuration: 7200,
          customerVisibleStatus: status === "CLOSED" ? "Servicio cerrado" : status === "IN_TRANSIT" ? "En tránsito" : "Servicio confirmado",
          proofReady: status === "CLOSED",
        },
      });

      if ((await prisma.tripEvent.count({ where: { tripId: trip.id } })) === 0) {
        await prisma.tripEvent.create({
          data: {
            tenantId: tenant.id,
            tripId: trip.id,
            toStatus: status,
            note: "Evento demo inicial.",
            visibleToCustomer: true,
          },
        });
      }

      // Prueba de entrega coherente con el estado del viaje: desde AT-06 el viaje en
      // EVIDENCE_SUBMITTED solo avanza por approveProofAction (necesita una prueba SUBMITTED) y
      // el CERRADO debe tener su prueba APPROVED.
      if (status === "CLOSED" || status === "EVIDENCE_SUBMITTED") {
        const approved = status === "CLOSED";
        await prisma.proofOfDelivery.upsert({
          where: { tripId: trip.id },
          update: {},
          create: {
            tenantId: tenant.id,
            tripId: trip.id,
            receiverName: "Receptor Demo",
            observation: approved ? "Entrega demo validada." : "Entrega demo pendiente de revisión.",
            status: approved ? "APPROVED" : "SUBMITTED",
            approvedAt: approved ? new Date() : null,
            signatureSvg: demoSignature,
          },
        });
        // Re-sembrar corrige filas antiguas que nacieron SUBMITTED en viajes cerrados.
        if (approved) {
          await prisma.proofOfDelivery.updateMany({
            where: { tripId: trip.id, tenantId: tenant.id, status: { not: "APPROVED" } },
            data: { status: "APPROVED", approvedAt: new Date() },
          });
        }
        deliveries.push({ tenantId: tenant.id, tripId: trip.id });
      }
    }

    const incidentTrip = await prisma.trip.findFirst({ where: { tenantId: tenant.id, status: "IN_TRANSIT" } });
    if (incidentTrip) {
      await prisma.incident.upsert({
        where: { id: `${tenant.id.slice(0, 8)}-0000-4000-8000-000000000001` },
        update: {},
        create: {
          id: `${tenant.id.slice(0, 8)}-0000-4000-8000-000000000001`,
          tenantId: tenant.id,
          customerAccountId: incidentTrip.customerAccountId,
          tripId: incidentTrip.id,
          category: "Retraso",
          priority: "MEDIUM",
          internalDescription: "Demora demo por espera operativa.",
          customerMessage: "El servicio presenta una demora controlada. Operaciones esta dando seguimiento.",
          visibleToCustomer: true,
        },
      });
    }

    await prisma.notificationDelivery.upsert({
      where: { id: demoUuid(tenant.id, "0000-4000-8000-000000000101") },
      update: {},
      create: {
          id: demoUuid(tenant.id, "0000-4000-8000-000000000101"),
          tenantId: tenant.id,
          channel: "PORTAL",
          status: "SENT",
          subject: "Servicio confirmado",
          body: "Notificación demo visible en portal.",
          recipient: "portal",
      },
    });
    await prisma.notificationDelivery.upsert({
      where: { id: demoUuid(tenant.id, "0000-4000-8000-000000000102") },
      update: {},
      create: {
          id: demoUuid(tenant.id, "0000-4000-8000-000000000102"),
          tenantId: tenant.id,
          channel: "MOCK_WHATSAPP",
          status: "DELIVERED",
          subject: "Unidad asignada",
          body: "Mensaje simulado de WhatsApp.",
          recipient: "+50760000000",
      },
    });

    // --- Datos demo Panamá: cumplimiento, contenedores y hazmat ---
    const DAY = 24 * 60 * 60 * 1000;
    const day = (n: number) => new Date(Date.now() + n * DAY);
    const complianceDemo = [
      { hx: "31", entityType: "CONDUCTOR", entityId: "DR-1", documentType: "Licencia", name: "Licencia categoria C", status: "VIGENTE", crit: "CRITICA", blocks: true, exp: day(250) },
      { hx: "32", entityType: "CONDUCTOR", entityId: "DR-1", documentType: "Capacitacion", name: "Capacitacion mercancias peligrosas", status: "VIGENTE", crit: "ALTA", blocks: true, exp: day(150) },
      { hx: "33", entityType: "VEHICULO", entityId: "VH-1", documentType: "Seguro", name: "Poliza de seguro", status: "VIGENTE", crit: "ALTA", blocks: true, exp: day(80) },
      { hx: "34", entityType: "VEHICULO", entityId: "VH-1", documentType: "Revisado", name: "Revisado vehicular", status: "VIGENTE", crit: "MEDIA", blocks: false, exp: day(18) },
      { hx: "35", entityType: "EQUIPO", entityId: "EQ-1", documentType: "PPC", name: "PPC / Registro tecnico", status: "VIGENTE", crit: "CRITICA", blocks: true, exp: day(120) },
      { hx: "36", entityType: "VEHICULO", entityId: "VH-2", documentType: "Seguro", name: "Poliza de seguro", status: "VIGENTE", crit: "ALTA", blocks: true, exp: day(-3) },
    ] as const;
    for (const c of complianceDemo) {
      await prisma.complianceDocument.upsert({
        where: { id: demoUuid(tenant.id, `0000-4000-8000-0000000003${c.hx}`) },
        // Los vencimientos son relativos a "hoy": re-sembrar debe refrescarlos,
        // si no el escenario demo caduca con el calendario (VH-1 vencio el 2026-10-05).
        update: { status: c.status, expiresAt: c.exp },
        create: {
          id: demoUuid(tenant.id, `0000-4000-8000-0000000003${c.hx}`),
          tenantId: tenant.id,
          entityType: c.entityType,
          entityId: c.entityId,
          documentType: c.documentType,
          name: c.name,
          status: c.status,
          criticality: c.crit,
          blocksDispatch: c.blocks,
          expiresAt: c.exp,
        },
      });
    }

    const containerDemo = [
      { hx: "41", reference: `${tenant.slug.toUpperCase()}-CT-0001`, operationType: "IMPORTACION", status: "EN_TRANSITO", containerNumber: "MSCU1234567", size: "S40", type: "SECO", shippingLine: "MSC", terminal: "MIT", freeDays: 5, gateOutAt: day(-8), returnDeadline: day(-3) },
      { hx: "42", reference: `${tenant.slug.toUpperCase()}-CT-0002`, operationType: "IMPORTACION", status: "RETIRADO", containerNumber: "TCLU7654321", size: "S20", type: "REFRIGERADO", shippingLine: "Maersk", terminal: "PSA", freeDays: 5, gateOutAt: day(-4), returnDeadline: day(1) },
      { hx: "43", reference: `${tenant.slug.toUpperCase()}-CT-0003`, operationType: "EXPORTACION", status: "LIBERADO", containerNumber: "CAIU1112223", size: "S40", type: "SECO", shippingLine: "CMA CGM", terminal: "CCT", freeDays: 7, availableAt: day(-1) },
    ] as const;
    for (const ct of containerDemo) {
      await prisma.container.upsert({
        where: { id: demoUuid(tenant.id, `0000-4000-8000-0000000004${ct.hx}`) },
        update: {
          status: ct.status,
          gateOutAt: "gateOutAt" in ct ? ct.gateOutAt : null,
          availableAt: "availableAt" in ct ? ct.availableAt : null,
          returnDeadline: "returnDeadline" in ct ? ct.returnDeadline : null,
        },
        create: {
          id: demoUuid(tenant.id, `0000-4000-8000-0000000004${ct.hx}`),
          tenantId: tenant.id,
          reference: ct.reference,
          operationType: ct.operationType,
          status: ct.status,
          containerNumber: ct.containerNumber,
          size: ct.size,
          type: ct.type,
          shippingLine: ct.shippingLine,
          terminal: ct.terminal,
          freeDays: ct.freeDays,
          gateOutAt: "gateOutAt" in ct ? ct.gateOutAt : null,
          availableAt: "availableAt" in ct ? ct.availableAt : null,
          returnDeadline: "returnDeadline" in ct ? ct.returnDeadline : null,
        },
      });
    }

    const hazmatDemo = [
      { hx: "51", reference: `${tenant.slug.toUpperCase()}-HZ-0001`, productName: "Jet-A", unNumber: "UN1863", status: "APROBACION_OPERACIONAL", complianceState: "CUMPLE", loadPoint: "Refineria", deliveryPoint: "Aeropuerto Tocumen", driverCode: "DR-1", vehicleCode: "VH-1", tankCode: "EQ-1", safetyDataSheetRef: "SDS-JETA-2026", authorizedRoute: "Panama - Tocumen", authorizedSchedule: "06:00-18:00", contingencyPlanRef: "PC-2026" },
      { hx: "52", reference: `${tenant.slug.toUpperCase()}-HZ-0002`, productName: "Diesel", unNumber: "UN1202", status: "DOCUMENTACION_PENDIENTE", complianceState: "NO_CUMPLE", loadPoint: "Terminal AES", deliveryPoint: "Estacion Via Espana", driverCode: "DR-3", vehicleCode: "VH-3", tankCode: "EQ-3", safetyDataSheetRef: null, authorizedRoute: null, authorizedSchedule: null, contingencyPlanRef: null },
    ] as const;
    for (const hz of hazmatDemo) {
      await prisma.hazmatShipment.upsert({
        where: { id: demoUuid(tenant.id, `0000-4000-8000-0000000005${hz.hx}`) },
        update: {},
        create: {
          id: demoUuid(tenant.id, `0000-4000-8000-0000000005${hz.hx}`),
          tenantId: tenant.id,
          reference: hz.reference,
          productName: hz.productName,
          unNumber: hz.unNumber,
          hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
          status: hz.status,
          complianceState: hz.complianceState,
          loadPoint: hz.loadPoint,
          deliveryPoint: hz.deliveryPoint,
          driverCode: hz.driverCode,
          vehicleCode: hz.vehicleCode,
          tankCode: hz.tankCode,
          safetyDataSheetRef: hz.safetyDataSheetRef,
          authorizedRoute: hz.authorizedRoute,
          authorizedSchedule: hz.authorizedSchedule,
          contingencyPlanRef: hz.contingencyPlanRef,
        },
      });
    }

    // Líneas financieras demo sobre los primeros viajes → rentabilidad demostrable.
    const finTrips = await prisma.trip.findMany({ where: { tenantId: tenant.id }, orderBy: { reference: "asc" }, take: 3 });
    const finLines = [
      { kind: "INGRESO", category: "TARIFA_BASE", amount: 1200 },
      { kind: "INGRESO", category: "RECARGO", amount: 150 },
      { kind: "COSTO", category: "COMBUSTIBLE", amount: 380 },
      { kind: "COSTO", category: "PEAJE", amount: 60 },
      { kind: "COSTO", category: "CONDUCTOR", amount: 200 },
    ] as const;
    for (let ti = 0; ti < finTrips.length; ti += 1) {
      for (let li = 0; li < finLines.length; li += 1) {
        const fl = finLines[li];
        await prisma.tripFinancialEntry.upsert({
          where: { id: demoUuid(tenant.id, `0000-4000-8000-0000000006${ti}${li}`) },
          update: {},
          create: {
            id: demoUuid(tenant.id, `0000-4000-8000-0000000006${ti}${li}`),
            tenantId: tenant.id,
            tripId: finTrips[ti].id,
            kind: fl.kind,
            category: fl.category,
            amount: fl.amount,
          },
        });
      }
    }

    // Orden de mantenimiento demo (equipo bloqueado).
    await prisma.maintenanceOrder.upsert({
      where: { id: demoUuid(tenant.id, "0000-4000-8000-000000000701") },
      update: {},
      create: {
        id: demoUuid(tenant.id, "0000-4000-8000-000000000701"),
        tenantId: tenant.id,
        assetType: "VEHICULO",
        assetCode: "VH-2",
        type: "CORRECTIVO",
        status: "EN_PROGRESO",
        blocksAsset: true,
        description: "Reparacion de frenos",
        provider: "Taller Central",
      },
    });

    await prisma.auditLog.upsert({
      where: { id: demoUuid(tenant.id, "0000-4000-8000-000000000201") },
      update: {},
      create: {
        id: demoUuid(tenant.id, "0000-4000-8000-000000000201"),
        tenantId: tenant.id,
        action: "demo.seed",
        entity: "Tenant",
        entityId: tenant.id,
        after: { slug: tenant.slug, seeded: true },
      },
    });
  }

  // Al final: si el almacén no responde, el resto de los datos ya quedó sembrado.
  try {
    for (const delivery of deliveries) await ensureDemoDeliveryEvidence(prisma, delivery);
  } catch (error) {
    throw new Error(
      "[seed] No se pudo guardar la foto de las entregas de demostración. Compruebe que el almacén esté levantado " +
        "(`pnpm local:up && pnpm storage:init`) y repita `pnpm db:seed`.",
      { cause: error },
    );
  } finally {
    await getDb().$disconnect();
  }

  console.log(
    APP_ENV === "local"
      ? "Seed completed. Demo credentials are documented in README.md."
      : `Seed completed (APP_ENV=${APP_ENV}). Las cuentas demo usan SEED_PASSWORD y SEED_TOTP_SECRET del entorno.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
