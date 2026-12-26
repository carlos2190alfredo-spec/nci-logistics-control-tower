"use server";

import { revalidatePath } from "next/cache";
import { LOCATION_CONSENT_VERSION } from "@/lib/domain/driver-position";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit, auditAccessCut } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requireModuleEnabled } from "@/lib/server/modules";

/**
 * Consentimiento del conductor para registrar su posición al cambiar de estado (ADR-044, Ley 81).
 * Solo el propio conductor decide por su cuenta: el usuario sale de la sesión y el tenant de la ruta y la
 * membresía; nada del formulario decide a quién afecta. Aceptar exige el módulo encendido; retirar siempre
 * se puede (y borra lo guardado de ese conductor).
 */

export async function acceptLocationConsentAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.driverDevice.share");
  await requireModuleEnabled(tenant.id, "driver_position");

  const now = new Date();
  await getDb().$transaction(async (tx) => {
    await tx.driverLocationConsent.upsert({
      where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
      create: { tenantId: tenant.id, userId: user.id, textVersion: LOCATION_CONSENT_VERSION, acceptedAt: now },
      update: { textVersion: LOCATION_CONSENT_VERSION, acceptedAt: now, revokedAt: null },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver_position.consent.accept",
      entity: "DriverLocationConsent",
      entityId: user.id,
      after: { textVersion: LOCATION_CONSENT_VERSION },
    }, tx);
  });
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("Gracias. Se registrará su posición al cambiar un viaje de estado. Puede retirarlo cuando quiera.");
}

export async function revokeLocationConsentAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.driverDevice.share");
  const db = getDb();

  const driver = await db.driver.findFirst({ where: { tenantId: tenant.id, userId: user.id }, select: { id: true } });
  const [revoked, deleted] = await db.$transaction([
    db.driverLocationConsent.updateMany({
      where: { tenantId: tenant.id, userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    // Retirar el consentimiento borra lo ya guardado de este conductor (solo en esta empresa).
    db.tripStatusPosition.deleteMany({ where: { tenantId: tenant.id, driverId: driver?.id ?? "00000000-0000-0000-0000-000000000000" } }),
  ]);
  if (revoked.count === 0 && deleted.count === 0) return actionError("No había un consentimiento vigente.");

  await auditAccessCut({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "driver_position.consent.revoke",
    entity: "DriverLocationConsent",
    entityId: user.id,
    after: { deletedPositions: deleted.count },
  });
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("Consentimiento retirado. Se borraron las posiciones guardadas de su cuenta.");
}
