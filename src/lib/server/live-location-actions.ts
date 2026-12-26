"use server";

import { revalidatePath } from "next/cache";
import { LIVE_LOCATION_CONSENT_VERSION } from "@/lib/domain/live-location";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { appUrl } from "@/lib/server/app-url";
import { audit, auditAccessCut } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import {
  acceptLiveConsent,
  createDeviceCode,
  getDriverLiveState,
  removeDeviceCode,
  setLiveSharingPaused,
  withdrawLiveConsent,
} from "@/lib/server/live-location";
import { requireModuleEnabled } from "@/lib/server/modules";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/**
 * Decisiones del propio conductor sobre su ubicación en vivo (ADR-073). La cuenta sale de la sesión y la empresa
 * de la ruta y la membresía; nada del formulario decide a quién afecta. Aceptar y crear un código exigen el
 * módulo encendido (y por tanto la revisión legal); retirar siempre se puede.
 */

export type DeviceCodeResult = ActionResult & { code?: string; url?: string };

const asDriver = (tenantSlug: string) => requireTenantPermission(tenantSlug, "tenant.driverDevice.share");

function driverEntry(
  context: Awaited<ReturnType<typeof asDriver>>,
  action: string,
  entity: string,
  after?: Record<string, unknown>,
) {
  return {
    tenantId: context.tenant.id,
    actorId: context.user.id,
    actorRole: context.membership.role,
    action,
    entity,
    entityId: context.user.id,
    after,
  };
}

export async function acceptLiveConsentAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const context = await asDriver(tenantSlug);
  await requireModuleEnabled(context.tenant.id, "live_position");

  const entry = driverEntry(context, "live_position.consent.accept", "DriverLiveLocationConsent", {
    textVersion: LIVE_LOCATION_CONSENT_VERSION,
  });
  await acceptLiveConsent(context.tenant.id, context.user.id, (tx) => audit(entry, tx));
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("Gracias. Se compartirá su ubicación solo durante un viaje en curso. Puede retirarlo cuando quiera.");
}

export async function revokeLiveConsentAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const context = await asDriver(tenantSlug);
  const { withdrawn, deletedPositions } = await withdrawLiveConsent(context.tenant.id, context.user.id);
  if (!withdrawn && deletedPositions === 0) return actionError("No había un consentimiento vigente.");

  await auditAccessCut(driverEntry(context, "live_position.consent.revoke", "DriverLiveLocationConsent", { deletedPositions }));
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("Consentimiento retirado. Se borraron sus posiciones y se anuló el código de su teléfono.");
}

/** Pausar siempre se puede y vale para la pantalla y para Traccar Client: el servidor deja de guardar. */
export async function pauseLiveSharingAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const context = await asDriver(tenantSlug);
  if (await setLiveSharingPaused(context.tenant.id, context.user.id, true)) {
    await auditAccessCut(driverEntry(context, "live_position.sharing.pause", "DriverLiveLocationConsent"));
  }
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("En pausa: no se guarda nada.");
}

export async function resumeLiveSharingAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const context = await asDriver(tenantSlug);
  await requireModuleEnabled(context.tenant.id, "live_position");
  const entry = driverEntry(context, "live_position.sharing.resume", "DriverLiveLocationConsent");
  await setLiveSharingPaused(context.tenant.id, context.user.id, false, (tx) => audit(entry, tx));
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("Compartiendo de nuevo.");
}

export async function createDeviceCodeAction(
  tenantSlug: string,
  _previous: DeviceCodeResult,
  _formData: FormData,
): Promise<DeviceCodeResult> {
  const context = await asDriver(tenantSlug);
  const { tenant, user } = context;
  await requireModuleEnabled(tenant.id, "live_position");
  if (!(await getDriverLiveState(tenant.id, user.id)).consentAccepted) {
    return actionError("Primero acepte compartir su ubicación.");
  }
  const rate = await enforceRateLimit({ scope: "live_position.code", key: `${tenant.id}:${user.id}`, limit: 10, windowSeconds: 3600 });
  if (!rate.allowed) return actionError("Demasiados códigos seguidos. Intente más tarde.");

  // La URL primero: si la aplicación no la tiene configurada, el código anterior no se anula en vano.
  const url = appUrl("/api/live-location/device");
  const entry = driverEntry(context, "live_position.device.create", "DriverLocationDevice");
  const code = await createDeviceCode(tenant.id, user.id, (tx) => audit(entry, tx));
  revalidatePath(`/t/${tenantSlug}/driver`);
  return { ...actionOk("Código creado. Cópielo ahora: no se vuelve a mostrar."), code, url };
}

export async function removeDeviceCodeAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const context = await asDriver(tenantSlug);
  if (!(await removeDeviceCode(context.tenant.id, context.user.id))) return actionError("No había un código activo.");

  await auditAccessCut(driverEntry(context, "live_position.device.remove", "DriverLocationDevice"));
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk("Código anulado. Ese teléfono ya no puede enviar su ubicación.");
}
