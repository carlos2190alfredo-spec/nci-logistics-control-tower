import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import {
  createThrowawayTenant,
  destroyThrowawayTenant,
  type ThrowawayTenant,
} from "./helpers/tenant-factory";

/**
 * ADR-064 (lote 5): documentos que vencen y bloquean, fechas sin hora, relojes de demora y detención, cargo de
 * contenedor con monto y horario semanal del conductor. Tenant descartable. Los locators usan `:visible` por la copia
 * oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let tripBlockedId: string;
let tripPendingId: string;
let containerId: string;
let expiredDriver: { id: string; code: string };
let pendingDriver: { id: string; code: string };
let vehicles: { id: string }[];
let equipment: { id: string }[];

/** Día de Panamá `YYYY-MM-DD`, desplazado `offset` días. */
function panamaDay(offset = 0): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Panama",
  }).format(new Date(Date.now() + offset * 86_400_000));
}

const shown = (day: string) =>
  new Intl.DateTimeFormat("es-PA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({
    data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente Fechas" },
  });
  const service = await db.serviceType.findFirstOrThrow({
    where: { tenantId: tenant.id },
  });
  const driver = (code: string) =>
    db.driver.create({
      data: { tenantId: tenant.id, code, name: code, license: "E2E" },
    });
  expiredDriver = await driver("ZZ-DRV-EXP");
  pendingDriver = await driver("ZZ-DRV-PEN");
  vehicles = await Promise.all(
    [1, 2].map((n) =>
      db.vehicle.create({
        data: {
          tenantId: tenant.id,
          code: `ZZ-VH-${n}`,
          plate: `ZZ-${n}`,
          type: "Camión",
        },
      }),
    ),
  );
  equipment = await Promise.all(
    [1, 2].map((n) =>
      db.equipment.create({
        data: { tenantId: tenant.id, code: `ZZ-EQ-${n}`, type: "Chasis" },
      }),
    ),
  );
  const trip = (reference: string, days: number) =>
    db.trip.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: customer.id,
        serviceTypeId: service.id,
        reference,
        status: "CONFIRMED",
        origin: "Colón",
        destination: "Balboa",
        scheduledAt: new Date(Date.now() + days * 86_400_000),
      },
    });
  tripBlockedId = (await trip("ZZ-BLOQ", 20)).id;
  tripPendingId = (await trip("ZZ-PEND", 40)).id;
  containerId = (
    await db.container.create({
      data: {
        tenantId: tenant.id,
        reference: "ZZ-CONT-FECHAS",
        operationType: "IMPORTACION",
        status: "EN_TERMINAL",
      },
    })
  ).id;
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

async function openOwner(page: Page, path: string) {
  page.setDefaultTimeout(30_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}${path}`, {
    waitUntil: "domcontentloaded",
  });
}

async function registerDocument(
  page: Page,
  input: { entityId: string; name: string; expires: string },
) {
  await page
    .locator("summary:visible", { hasText: "Registrar documento" })
    .click();
  // Por nombre de control: las etiquetas obligatorias llevan "*".
  const control = (name: string) => page.locator(`[name="${name}"]:visible`);
  await control("entityType").selectOption("CONDUCTOR");
  await control("entityId").fill(input.entityId);
  await control("documentType").fill("Licencia");
  await control("name").fill(input.name);
  await control("expiresAt").fill(input.expires);
  await control("blocksDispatch").check();
  await page.getByRole("button", { name: "Registrar documento" }).click();
  await expect
    .poll(() =>
      db.complianceDocument.count({
        where: { tenantId: tenant.id, name: input.name },
      }),
    )
    .toBe(1);
}

async function assign(
  page: Page,
  tripId: string,
  driverId: string,
  index: number,
) {
  await page.goto(`/t/${tenant.slug}/trips`);
  await page.waitForLoadState("networkidle");
  const card = page.getByTestId(`trip-card-${tripId}`);
  await card.getByLabel("Vehículo").selectOption(vehicles[index].id);
  await card.getByLabel("Equipo").selectOption(equipment[index].id);
  await card.getByLabel("Conductor").selectOption(driverId);
  await card.getByRole("button", { name: "Asignar" }).click();
  return card;
}

test("CUMPL-001 una licencia vencida y sin verificar bloquea la asignación y conserva su fecha", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openOwner(page, "/compliance");
  const yesterday = panamaDay(-1);
  await registerDocument(page, {
    entityId: expiredDriver.code,
    name: "Licencia ZZ vencida",
    expires: yesterday,
  });

  await page.goto(`/t/${tenant.slug}/compliance`);
  const row = page.getByRole("row", { name: /Licencia ZZ vencida/ });
  await expect(row).toContainText("Vencido");
  await expect(row).toContainText(shown(yesterday));

  const card = await assign(page, tripBlockedId, expiredDriver.id, 0);
  await expect(card.getByRole("alert")).toContainText(
    "Documentos de cumplimiento bloqueantes",
  );
  expect(
    (await db.trip.findUniqueOrThrow({ where: { id: tripBlockedId } })).status,
  ).toBe("CONFIRMED");
});

test("CUMPL-002 un documento Pendiente avisa sin bloquear y se puede verificar", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openOwner(page, "/compliance");
  await registerDocument(page, {
    entityId: pendingDriver.code,
    name: "Licencia ZZ pendiente",
    expires: panamaDay(400),
  });

  await assign(page, tripPendingId, pendingDriver.id, 1);
  await expect(page.getByText(/sin verificar/i).first()).toBeVisible();
  await expect
    .poll(
      async () =>
        (await db.trip.findUniqueOrThrow({ where: { id: tripPendingId } }))
          .status,
    )
    .toBe("ASSIGNED");

  await page.goto(`/t/${tenant.slug}/compliance`);
  const row = page.getByRole("row", { name: /Licencia ZZ pendiente/ });
  await row.getByRole("button", { name: "Verificar" }).click();
  await expect(row).toContainText("Vigente");
  const doc = await db.complianceDocument.findFirstOrThrow({
    where: { tenantId: tenant.id, name: "Licencia ZZ pendiente" },
  });
  expect(doc.verifiedById).toBe(tenant.owner.id);
});

test("CONT-001 un contenedor en terminal muestra sus relojes y el cargo calcula su monto", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openOwner(page, `/containers/${containerId}`);
  const field = (name: string) => page.locator(`[name="${name}"]:visible`);
  const demurrage = page.locator('[data-testid="clock-demurrage"]:visible');
  const detention = page.locator('[data-testid="clock-detention"]:visible');
  const save = page.getByRole("button", { name: "Guardar fechas" });

  // Disponible hace 3 días, 2 libres: con el día de disponible como día 1 son 4 días, 2 facturables.
  await field("availableAt").fill(panamaDay(-3));
  await field("demurrageFreeDays").fill("2");
  await field("detentionFreeDays").fill("4");
  await save.click();
  await expect(demurrage).toContainText("2 día(s) facturable(s)");

  await field("gateOutAt").fill(panamaDay(0));
  await save.click();
  await expect(detention).toContainText("3 día(s) libre(s) restantes");
  await expect(demurrage).toContainText("Cargo cerrado");

  await page.locator("summary:visible", { hasText: "Registrar cargo" }).click();
  await field("ratePerDay").fill("100.50");
  await page.getByRole("button", { name: "Registrar cargo" }).click();
  const charge = page.locator('[data-testid="container-charge"]:visible');
  await expect(charge).toContainText("201.00");

  await charge.getByRole("button", { name: "Cerrar cargo" }).click();
  await expect
    .poll(async () => {
      const row = await db.containerCharge.findFirst({
        where: { tenantId: tenant.id },
      });
      return `${row?.status} ${row?.actualAmount}`;
    })
    .toBe("CERRADO 201");

  // FIN-05: el cargo cerrado pasa como ingreso a las cuentas del viaje que se indique.
  await charge.getByLabel("Referencia del viaje").fill("ZZ-BLOQ");
  await charge.getByRole("button", { name: "Pasar al viaje" }).click();
  await expect(charge).toContainText("en las cuentas del viaje");
  const line = await db.tripFinancialEntry.findFirstOrThrow({ where: { tenantId: tenant.id, tripId: tripBlockedId } });
  expect(`${line.kind} ${line.category} ${line.amount}`).toBe("INGRESO DEMURRAGE_FACTURABLE 201");

  // Tras avanzar, el desplegable propone el siguiente paso y nunca se queda en «Cancelado».
  const next = page.locator('select[name="nextStatus"]:visible');
  await page.getByRole("button", { name: "Avanzar estado" }).locator("visible=true").click();
  await expect
    .poll(async () => (await db.container.findUniqueOrThrow({ where: { id: containerId } })).status)
    .toBe("GATE_IN");
  await expect(next).toHaveValue("RETIRADO");

  // La fecha que estampa el cambio de estado aparece en el formulario: guardarlo después no la borra.
  await db.container.update({
    where: { id: containerId },
    data: { status: "RETIRADO", gateOutAt: null },
  });
  await page.reload();
  const gateOut = page.locator('[name="gateOutAt"]:visible');
  await expect(gateOut).toHaveValue("");
  await page.getByRole("button", { name: "Avanzar estado" }).locator("visible=true").click();
  await expect(gateOut).toHaveValue(panamaDay(0));
});
test("SCHED-001 el horario semanal se guarda y se vuelve a ver", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openOwner(page, `/admin/drivers/${expiredDriver.id}/schedule`);
  await page.locator('input[name="MONDAY_start"]:visible').fill("06:00");
  await page.locator('input[name="MONDAY_end"]:visible').fill("14:00");
  await page.getByRole("button", { name: "Guardar horario" }).click();
  await expect(page.getByText("Horario guardado.")).toBeVisible();
  await page.reload();
  await expect(page.locator('input[name="MONDAY_start"]:visible')).toHaveValue(
    "06:00",
  );
  await expect(page.locator('input[name="MONDAY_end"]:visible')).toHaveValue(
    "14:00",
  );
});

test("CUMPL-003 la expiración de una excepción se guarda en hora de Panamá", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openOwner(page, "/compliance");
  await page.locator("summary:visible", { hasText: "Aprobar excepción" }).click();
  const control = (name: string) => page.locator(`[name="${name}"]:visible`);
  await control("targetKey").selectOption("VEHICULO:ZZ-VH-2");
  await control("expiresAt").fill("2031-05-10T15:30");
  await control("justification").fill("Permiso en trámite ante la autoridad");
  await page.getByRole("button", { name: "Aprobar excepción" }).click();
  await expect
    .poll(async () =>
      (
        await db.complianceException.findFirst({
          where: { tenantId: tenant.id },
        })
      )?.expiresAt?.toISOString(),
    )
    .toBe("2031-05-10T20:30:00.000Z");
});

test("ASIG-001 un viaje largo sigue ocupando al conductor pasadas las 6 horas", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const day = panamaDay(60);
  const base = await db.trip.findUniqueOrThrow({ where: { id: tripBlockedId } });
  const driver = await db.driver.create({
    data: { tenantId: tenant.id, code: "ZZ-DRV-LARGO", name: "ZZ-DRV-LARGO", license: "E2E" },
  });
  const make = (reference: string, time: string, status: "ASSIGNED" | "CONFIRMED") =>
    db.trip.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: base.customerAccountId,
        serviceTypeId: base.serviceTypeId,
        reference,
        status,
        origin: "Colón",
        destination: "David",
        scheduledAt: new Date(`${day}T${time}:00-05:00`),
        expectedDuration: 12 * 3600,
        ...(status === "ASSIGNED" ? { driverId: driver.id } : {}),
      },
    });
  await make("ZZ-LARGO", "06:00", "ASSIGNED");
  const second = await make("ZZ-TARDE", "15:00", "CONFIRMED");

  await openOwner(page, "/trips");
  const card = await assign(page, second.id, driver.id, 0);
  await expect(card.getByRole("alert")).toContainText("Conflicto de agenda");
  await expect(card.getByRole("alert")).toContainText("ZZ-LARGO");
});

test("HAZ-001 se aprueba solo al final, se vuelve a comprobar al despachar y la orden se puede corregir", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const doc = (entityType: "CONDUCTOR" | "VEHICULO" | "EQUIPO", entityId: string) =>
    db.complianceDocument.create({
      data: {
        tenantId: tenant.id,
        entityType,
        entityId,
        documentType: "Permiso hazmat",
        name: `Permiso ${entityId}`,
        status: "VIGENTE",
        expiresAt: new Date(`${panamaDay(10)}T00:00:00Z`),
      },
    });
  const driverDoc = await doc("CONDUCTOR", "HZ-DRV");
  await doc("VEHICULO", "HZ-VH");
  await doc("EQUIPO", "HZ-TK");
  const order = (reference: string, status: "ORDEN_RECIBIDA" | "ELEGIBILIDAD_CALCULADA") =>
    db.hazmatShipment.create({
      data: {
        tenantId: tenant.id,
        reference,
        productName: "Diésel",
        hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
        driverCode: "HZ-DRV",
        vehicleCode: "HZ-VH",
        tankCode: "HZ-TK",
        safetyDataSheetRef: "SDS-1",
        authorizedRoute: "Colón → Balboa",
        authorizedSchedule: "06:00-18:00",
        contingencyPlanRef: "PC-1",
        status,
      },
    });
  const early = await order("ZZ-HZ-NUEVA", "ORDEN_RECIBIDA");
  const ready = await order("ZZ-HZ-LISTA", "ELEGIBILIDAD_CALCULADA");

  await openOwner(page, `/hazmat/${early.id}`);
  const approve = page.getByRole("button", { name: "Aprobar despacho" }).locator("visible=true");
  await expect(page.getByText(/La aprobación se habilita/).locator("visible=true")).toBeVisible();
  await expect(approve).toHaveCount(0);

  await page.goto(`/t/${tenant.slug}/hazmat/${ready.id}`);
  await approve.click();
  const current = () => db.hazmatShipment.findUniqueOrThrow({ where: { id: ready.id } });
  await expect.poll(async () => (await current()).status).toBe("APROBACION_OPERACIONAL");
  // La base cambia antes que la pantalla: sin esperar, «Avanzar estado» envía el formulario anterior.
  await expect(page.getByText(/Despacho aprobado/).locator("visible=true")).toBeVisible();

  const advance = page.getByRole("button", { name: "Avanzar estado" }).locator("visible=true");
  await advance.click();
  await expect.poll(async () => (await current()).status).toBe("PROGRAMADA");

  await db.complianceDocument.update({
    where: { id: driverDoc.id },
    data: { expiresAt: new Date(`${panamaDay(-1)}T00:00:00Z`) },
  });
  await advance.click();
  await expect(page.getByText(/No se puede despachar/).locator("visible=true")).toBeVisible();
  expect((await current()).status).toBe("PROGRAMADA");

  await page.locator("summary:visible", { hasText: "Editar orden" }).click();
  await page.locator('[name="driverCode"]:visible').fill("HZ-OTRO");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect.poll(async () => (await current()).driverCode).toBe("HZ-OTRO");
  expect((await current()).approvedAt).toBeNull();
  expect((await current()).status).toBe("ELEGIBILIDAD_CALCULADA");
});
