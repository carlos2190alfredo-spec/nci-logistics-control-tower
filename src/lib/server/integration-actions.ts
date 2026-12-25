"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { IntegrationConnectorType } from "@/generated/prisma";
import { idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { encryptCredential } from "@/lib/integrations/credential-crypto";
import { assertConnectorAvailable, CONNECTOR_CATALOG } from "@/lib/integrations/registry";

export async function saveIntegrationConfigAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.integrations.manage");

  const connectorType = formData.get("connectorType") as string;
  const catalogEntry = CONNECTOR_CATALOG.find((c) => c.type === connectorType);
  if (!catalogEntry) throw new Error("Conector no encontrado");
  assertConnectorAvailable(catalogEntry.type);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  const configValues: Record<string, string> = {};
  for (const field of catalogEntry.configSchema) {
    const val = formData.get(`config_${field.key}`)?.toString()?.trim() ?? "";
    if (val) configValues[field.key] = val;
  }
  const credentials = catalogEntry.credentialKeys.flatMap((key) => {
    const value = formData.get(`cred_${key}`)?.toString()?.trim() ?? "";
    return value ? [{ key, ...encryptCredential(value) }] : [];
  });

  // Configuración, credenciales y constancia: o entra todo o nada.
  await getDb().$transaction(async (tx) => {
    let connector = await tx.integrationConnector.findFirst({
      where: { type: connectorType as IntegrationConnectorType },
    });
    if (!connector) {
      connector = await tx.integrationConnector.create({
        data: {
          type: connectorType as IntegrationConnectorType,
          name: catalogEntry.name,
          description: catalogEntry.description,
          version: catalogEntry.version,
        },
      });
    }

    let integration = await tx.tenantIntegration.findFirst({
      where: { tenantId: tenant.id, connectorId: connector.id },
    });
    if (!integration) {
      integration = await tx.tenantIntegration.create({
        data: {
          tenantId: tenant.id,
          connectorId: connector.id,
          status: "CONFIGURING",
        },
      });
    }

    await tx.tenantIntegration.update({
      where: { id: integration.id },
      data: { config: configValues, status: "CONFIGURING" },
    });

    for (const { key, encryptedValue, iv, authTag } of credentials) {
      await tx.integrationCredential.upsert({
        where: { tenantIntegrationId_key: { tenantIntegrationId: integration.id, key } },
        update: { encryptedValue, iv, authTag },
        create: { tenantIntegrationId: integration.id, key, encryptedValue, iv, authTag },
      });
    }

    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "integration.configure",
      entity: "TenantIntegration",
      entityId: integration.id,
      after: { connectorType, configKeys: Object.keys(configValues) },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/integrations`);
  redirect(`/t/${tenantSlug}/admin/integrations`);
}

export async function toggleIntegrationAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const integrationId = String(formData.get("integrationId") ?? "");
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.integrations.manage");

  const db = getDb();
  const integration = await db.tenantIntegration.findFirstOrThrow({
    where: { id: integrationId, tenantId: tenant.id },
    include: { connector: true },
  });

  const newEnabled = !integration.enabled;
  // Apagar siempre se puede; encender, solo lo que tiene proveedor y con la identidad recién confirmada.
  if (newEnabled) {
    assertConnectorAvailable(integration.connector.type);
    const identity = await requireRecentIdentity();
    if (identity) return identity;
  }
  const newStatus = newEnabled ? "ENABLED" : "DISABLED";

  await db.$transaction(async (tx) => {
    await tx.tenantIntegration.update({
      where: { id: integrationId },
      data: { enabled: newEnabled, status: newStatus },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: newEnabled ? "integration.enable" : "integration.disable",
      entity: "TenantIntegration",
      entityId: integrationId,
      before: { enabled: integration.enabled },
      after: { enabled: newEnabled },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/integrations`);
  return idleActionResult;
}

export async function testIntegrationAction(formData: FormData) {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const integrationId = String(formData.get("integrationId") ?? "");
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.integrations.manage");

  const db = getDb();
  const integration = await db.tenantIntegration.findFirstOrThrow({
    where: { id: integrationId, tenantId: tenant.id },
    include: { connector: true },
  });
  assertConnectorAvailable(integration.connector.type);

  await db.$transaction(async (tx) => {
    await tx.integrationEvent.create({
      data: {
        tenantIntegrationId: integration.id,
        eventType: "connection_test",
        direction: "OUTBOUND",
        payload: { type: "test", connectorType: integration.connector.type },
        status: "SIMULATED",
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "integration.test",
      entity: "TenantIntegration",
      entityId: integrationId,
      after: { result: "simulated_ok", connectorType: integration.connector.type },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/integrations`);
}
