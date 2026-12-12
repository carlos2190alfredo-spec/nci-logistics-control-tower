"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/server/tenant-permissions";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { computeExpiry } from "@/lib/compliance/expiry";

const ENTITY_TYPES = [
  "TENANT", "CLIENTE", "PROVEEDOR", "SUBCONTRATISTA", "CONDUCTOR", "VEHICULO",
  "EQUIPO", "CONTENEDOR", "MERCANCIA", "ORDEN", "VIAJE", "CONTRATO", "RUTA",
  "TERMINAL", "NAVIERA", "AEROPUERTO",
] as const;

const SEVERITIES = ["INFO", "BAJA", "MEDIA", "ALTA", "CRITICA"] as const;

const createSchema = z.object({
  entityType: z.enum(ENTITY_TYPES),
  entityId: z.string().trim().min(1).max(120),
  documentType: z.string().min(2).max(80),
  name: z.string().min(2).max(160),
  number: z.string().max(80).optional(),
  issuingAuthority: z.string().max(120).optional(),
  holder: z.string().max(120).optional(),
  issuedAt: z.string().optional(),
  expiresAt: z.string().optional(),
  criticality: z.enum(SEVERITIES).default("MEDIA"),
  blocksDispatch: z.boolean().default(false),
  notes: z.string().max(1000).optional(),
});

function parseDate(v?: string): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const ALLOWED_MANAGE = ["TENANT_OWNER", "TENANT_ADMIN", "SAFETY_MANAGER"] as const;
const ALLOWED_VERIFY = ["TENANT_OWNER", "TENANT_ADMIN", "SAFETY_MANAGER"] as const;

export async function createComplianceDocumentAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...ALLOWED_MANAGE]);
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.manage")) {
    redirect(`/t/${tenantSlug}/compliance`);
  }

  const parsed = createSchema.parse({
    entityType: formData.get("entityType"),
    entityId: formData.get("entityId"),
    documentType: formData.get("documentType"),
    name: formData.get("name"),
    number: formData.get("number")?.toString()?.trim() || undefined,
    issuingAuthority: formData.get("issuingAuthority")?.toString()?.trim() || undefined,
    holder: formData.get("holder")?.toString()?.trim() || undefined,
    issuedAt: formData.get("issuedAt")?.toString() || undefined,
    expiresAt: formData.get("expiresAt")?.toString() || undefined,
    criticality: formData.get("criticality") || "MEDIA",
    blocksDispatch: formData.get("blocksDispatch") === "on",
    notes: formData.get("notes")?.toString()?.trim() || undefined,
  });

  const created = await getDb().complianceDocument.create({
    data: {
      tenantId: tenant.id,
      entityType: parsed.entityType,
      entityId: parsed.entityId,
      documentType: parsed.documentType,
      name: parsed.name,
      number: parsed.number ?? null,
      issuingAuthority: parsed.issuingAuthority ?? null,
      holder: parsed.holder ?? null,
      issuedAt: parseDate(parsed.issuedAt),
      expiresAt: parseDate(parsed.expiresAt),
      criticality: parsed.criticality,
      blocksDispatch: parsed.blocksDispatch,
      notes: parsed.notes ?? null,
      status: "PENDIENTE",
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "compliance.document.create",
    entity: "ComplianceDocument",
    entityId: created.id,
    after: { entityType: parsed.entityType, documentType: parsed.documentType, blocksDispatch: parsed.blocksDispatch },
  });

  revalidatePath(`/t/${tenantSlug}/compliance`);
  redirect(`/t/${tenantSlug}/compliance`);
}

const verifySchema = z.object({
  documentId: z.string().uuid(),
  decision: z.enum(["VIGENTE", "RECHAZADO", "SUSPENDIDO", "REEMPLAZADO"]),
  validationSource: z.string().max(200).optional(),
});

const DECISION_MESSAGE = {
  VIGENTE: "Documento verificado.",
  RECHAZADO: "Documento rechazado.",
  SUSPENDIDO: "Documento suspendido.",
  REEMPLAZADO: "Documento marcado como reemplazado.",
} as const;

/** Verificar, rechazar, suspender o dar por reemplazado un documento (ADR-064). */
export async function verifyComplianceDocumentAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...ALLOWED_VERIFY]);
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.verify")) {
    return actionError("Su rol no puede verificar documentos.");
  }

  const parsed = verifySchema.safeParse({
    documentId: formData.get("documentId"),
    decision: formData.get("decision"),
    validationSource: formData.get("validationSource")?.toString()?.trim() || undefined,
  });
  if (!parsed.success) return actionError("Solicitud no válida.");
  const { documentId, decision, validationSource } = parsed.data;

  const db = getDb();
  const doc = await db.complianceDocument.findFirst({ where: { id: documentId, tenantId: tenant.id } });
  if (!doc) return actionError("El documento no existe.");

  const now = new Date();
  const expired = (expiresAt: Date | null) =>
    computeExpiry({ expiresAt, alertDaysBefore: [], now }).derived === "VENCIDO";

  if (decision === "VIGENTE" && expired(doc.expiresAt)) {
    return actionError("El documento ya venció. Registre el documento renovado.");
  }
  if (decision === "REEMPLAZADO") {
    // Dar por reemplazado levanta el bloqueo: solo con el documento nuevo ya verificado y sin vencer.
    const replacements = await db.complianceDocument.findMany({
      where: {
        tenantId: tenant.id,
        id: { not: doc.id },
        entityType: doc.entityType,
        entityId: { equals: doc.entityId, mode: "insensitive" },
        documentType: { equals: doc.documentType, mode: "insensitive" },
        status: "VIGENTE",
      },
      select: { expiresAt: true },
    });
    if (!replacements.some((other) => !expired(other.expiresAt))) {
      return actionError("Primero registre y verifique el documento que lo reemplaza (misma entidad y tipo).");
    }
  }

  await db.complianceDocument.updateMany({
    where: { id: doc.id, tenantId: tenant.id },
    data: {
      status: decision,
      validationSource: validationSource ?? null,
      verifiedById: user.id,
      verifiedAt: now,
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "compliance.document.verify",
    entity: "ComplianceDocument",
    entityId: doc.id,
    before: { status: doc.status },
    after: { status: decision },
  });

  revalidatePath(`/t/${tenantSlug}/compliance`);
  return actionOk(DECISION_MESSAGE[decision]);
}
