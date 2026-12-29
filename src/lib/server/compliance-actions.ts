"use server";

import { randomUUID } from "node:crypto";
import { toRecordId } from "@/lib/ids";
import { eventDay } from "@/lib/datetime";
import { escapeLikePattern } from "@/lib/server/like";
import { parseForm } from "@/lib/catalog/form";
import { choice, optionalText, requiredText } from "@/lib/server/form-schemas";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { processUploadThroughPipeline } from "@/lib/server/file-pipeline";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { UploadRejectedError, validateUploadedFile } from "@/lib/server/storage";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { blockingDocumentsNow } from "@/lib/compliance/eligibility";
import { canBlockDispatch, computeExpiry, parseAlertDays } from "@/lib/compliance/expiry";

const ENTITY_TYPES = [
  "TENANT", "CLIENTE", "PROVEEDOR", "SUBCONTRATISTA", "CONDUCTOR", "VEHICULO",
  "EQUIPO", "CONTENEDOR", "MERCANCIA", "ORDEN", "VIAJE", "CONTRATO", "RUTA",
  "TERMINAL", "NAVIERA", "AEROPUERTO",
] as const;

const SEVERITIES = ["INFO", "BAJA", "MEDIA", "ALTA", "CRITICA"] as const;

const createSchema = z.object({
  entityType: choice(ENTITY_TYPES, "el tipo de entidad"),
  entityId: requiredText("la entidad", 1, 120),
  documentType: requiredText("el tipo de documento", 2, 80),
  name: requiredText("el nombre del documento", 2, 160),
  number: optionalText("el número", 80),
  issuingAuthority: optionalText("la autoridad emisora", 120),
  holder: optionalText("el titular", 120),
  issuedAt: z.string().optional(),
  expiresAt: z.string().optional(),
  criticality: z.enum(SEVERITIES).default("MEDIA"),
  blocksDispatch: z.boolean().default(false),
  notes: optionalText("las observaciones", 1000),
  alertDaysBefore: z
    .string()
    .refine((text) => parseAlertDays(text) !== null, "Escriba los días de aviso como números separados por comas (máximo 12, de 0 a 3650).")
    .optional(),
});

/**
 * Las guardas de despacho enlazan estos documentos por código o placa (ADR-064): uno mal escrito no bloquearía nunca y
 * nadie lo sabría. Devuelve el valor tal como está en la flota, `null` si no existe, y lo escrito para los demás tipos.
 */
async function resolveEntity(tenantId: string, entityType: (typeof ENTITY_TYPES)[number], written: string) {
  const db = getDb();
  const same = { equals: escapeLikePattern(written), mode: "insensitive" as const };
  const where = { tenantId, code: same };
  if (entityType === "CONDUCTOR") return (await db.driver.findFirst({ where, select: { code: true } }))?.code ?? null;
  if (entityType === "EQUIPO") return (await db.equipment.findFirst({ where, select: { code: true } }))?.code ?? null;
  if (entityType === "CLIENTE") {
    const byCode = await db.customerAccount.findFirst({ where, select: { code: true } });
    return byCode?.code ?? (await db.customerAccount.findFirst({ where: { tenantId, name: same }, select: { name: true } }))?.name ?? null;
  }
  if (entityType !== "VEHICULO") return written;
  const byCode = await db.vehicle.findFirst({ where, select: { code: true } });
  return byCode?.code ?? (await db.vehicle.findFirst({ where: { tenantId, plate: same }, select: { plate: true } }))?.plate ?? null;
}

/**
 * El contenedor de un viaje puede venir solo como número en la solicitud, sin registro propio: no se rechaza, pero se
 * avisa cuando ningún contenedor registrado coincide, porque un número mal escrito no bloquearía nunca.
 */
async function containerNotice(tenantId: string, entityType: string, entityId: string, blocksDispatch: boolean) {
  if (entityType !== "CONTENEDOR" || !blocksDispatch) return "";
  const same = { equals: escapeLikePattern(entityId), mode: "insensitive" as const };
  const found = await getDb().container.findFirst({
    where: { tenantId, OR: [{ reference: same }, { containerNumber: same }] },
    select: { id: true },
  });
  return found
    ? ""
    : " Aviso: ningún contenedor registrado tiene esa referencia o número; solo bloqueará un viaje cuya solicitud indique ese mismo número.";
}

const UNKNOWN_ENTITY: Partial<Record<(typeof ENTITY_TYPES)[number], string>> = {
  CLIENTE: "No hay un cliente con ese código o nombre.",
  CONDUCTOR: "No hay un conductor con ese código.",
  VEHICULO: "No hay un vehículo con ese código o placa.",
  EQUIPO: "No hay un equipo con ese código.",
};

function parseDate(v?: string): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}


export async function createComplianceDocumentAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.manage");
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.manage")) {
    return actionError("Su rol no puede registrar documentos.");
  }

  const form = parseForm(createSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;
  const entityId = await resolveEntity(tenant.id, parsed.entityType, parsed.entityId);
  if (entityId === null) {
    const message = UNKNOWN_ENTITY[parsed.entityType]!;
    return actionError(message, { fieldErrors: { entityId: message } });
  }

  // En los tipos que el despacho no comprueba la marca no tendría efecto: no se guarda (ADR-087).
  const blocksDispatch = parsed.blocksDispatch && canBlockDispatch(parsed.entityType);
  await getDb().$transaction(async (tx) => {
    const created = await tx.complianceDocument.create({
      data: {
        tenantId: tenant.id,
        entityType: parsed.entityType,
        entityId,
        documentType: parsed.documentType,
        name: parsed.name,
        number: parsed.number ?? null,
        issuingAuthority: parsed.issuingAuthority ?? null,
        holder: parsed.holder ?? null,
        issuedAt: parseDate(parsed.issuedAt),
        expiresAt: parseDate(parsed.expiresAt),
        criticality: parsed.criticality,
        blocksDispatch,
        notes: parsed.notes ?? null,
        alertDaysBefore: parseAlertDays(parsed.alertDaysBefore ?? "")!,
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
      after: { entityType: parsed.entityType, documentType: parsed.documentType, blocksDispatch },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/compliance`);
  return actionOk(`Documento registrado.${await containerNotice(tenant.id, parsed.entityType, entityId, blocksDispatch)}`);
}

const updateSchema = createSchema.extend({ documentId: z.string().uuid() });

/** Estados que dan el documento por comprobado: al editarlo vuelve a «Pendiente». */
const VERIFIED_STATES: string[] = ["VIGENTE", "PROXIMO_A_VENCER", "VENCIDO"];

/**
 * Corrige los datos de un documento. Uno verificado vuelve a «Pendiente» (salvo que solo cambien los días de aviso); uno rechazado o suspendido conserva su
 * estado, para que editar no levante un bloqueo.
 */
export async function updateComplianceDocumentAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.manage");
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.manage")) return actionError("Su rol no puede editar documentos.");

  formData.set("documentId", toRecordId(formData.get("documentId")));
  const form = parseForm(updateSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const doc = await db.complianceDocument.findFirst({ where: { id: parsed.documentId, tenantId: tenant.id } });
  if (!doc) return actionError("El documento no existe.");
  if (doc.status === "REEMPLAZADO") return actionError("Un documento reemplazado no se edita.");
  const entityId = await resolveEntity(tenant.id, parsed.entityType, parsed.entityId);
  if (entityId === null) {
    const message = UNKNOWN_ENTITY[parsed.entityType]!;
    return actionError(message, { fieldErrors: { entityId: message } });
  }

  // Sin cambio de día se conserva el instante que ya estaba guardado.
  const date = (typed: string | undefined, previous: Date | null) =>
    typed && previous && eventDay(previous) === typed ? previous : parseDate(typed);
  const data = {
    entityType: parsed.entityType,
    entityId,
    documentType: parsed.documentType,
    name: parsed.name,
    number: parsed.number ?? null,
    issuingAuthority: parsed.issuingAuthority ?? null,
    holder: parsed.holder ?? null,
    issuedAt: date(parsed.issuedAt, doc.issuedAt),
    expiresAt: date(parsed.expiresAt, doc.expiresAt),
    criticality: parsed.criticality,
    blocksDispatch: parsed.blocksDispatch && canBlockDispatch(parsed.entityType),
    notes: parsed.notes ?? null,
    alertDaysBefore: parseAlertDays(parsed.alertDaysBefore ?? "")!,
  };
  // Las listas (días de aviso) se comparan por contenido, sin importar el orden.
  const comparable = (value: unknown) =>
    value instanceof Date ? value.getTime() : Array.isArray(value) ? [...value].sort().join(",") : value;
  const changed = (Object.keys(data) as (keyof typeof data)[]).filter((key) => comparable(doc[key]) !== comparable(data[key]));
  if (changed.length === 0) return actionOk("No había cambios.");

  // Cambiar solo cuándo avisar no cambia lo que se verificó (y en «Pendiente» no saldría como «Próximo a vencer»).
  const reverify = VERIFIED_STATES.includes(doc.status) && changed.some((key) => key !== "alertDaysBefore");
  // Un bloqueo solo se levanta con el documento renovado y verificado (ADR-064): editar no puede soltarlo, ni
  // cambiando la fecha, ni quitando la marca, ni pasándolo a otra unidad.
  const now = new Date();
  const after = { ...doc, ...data, status: reverify ? ("PENDIENTE" as const) : doc.status };
  const moved = data.entityType !== doc.entityType || data.entityId.toLowerCase() !== doc.entityId.toLowerCase();
  if (blockingDocumentsNow([doc], now).length > 0 && (moved || blockingDocumentsNow([after], now).length === 0)) {
    return actionError(
      "Este documento está bloqueando el despacho. Registre el renovado, verifíquelo y marque este como reemplazado.",
    );
  }
  const saved = await db.$transaction(async (tx) => {
    const result = await tx.complianceDocument.updateMany({
      where: { id: doc.id, tenantId: tenant.id, status: doc.status },
      data: {
        ...data,
        ...(reverify ? { status: "PENDIENTE" as const, verifiedById: null, verifiedAt: null, validationSource: null } : {}),
      },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "compliance.document.update",
      entity: "ComplianceDocument",
      entityId: doc.id,
      before: { status: doc.status, ...Object.fromEntries(changed.map((key) => [key, doc[key]])) },
      after: { status: reverify ? "PENDIENTE" : doc.status, ...Object.fromEntries(changed.map((key) => [key, data[key]])) },
    }, tx);
    return true;
  });
  if (!saved) return actionError("El documento cambió mientras lo editaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/compliance`);
  const notice = await containerNotice(tenant.id, data.entityType, data.entityId, data.blocksDispatch);
  const message = reverify ? "Documento actualizado. Vuelve a Pendiente: hay que verificarlo de nuevo." : "Documento actualizado.";
  return actionOk(`${message}${notice}`);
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
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.verify");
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
        entityId: { equals: escapeLikePattern(doc.entityId), mode: "insensitive" },
        documentType: { equals: escapeLikePattern(doc.documentType), mode: "insensitive" },
        status: "VIGENTE",
      },
      select: { expiresAt: true },
    });
    if (!replacements.some((other) => !expired(other.expiresAt))) {
      return actionError("Primero registre y verifique el documento que lo reemplaza (misma entidad y tipo).");
    }
  }

  await db.$transaction(async (tx) => {
    await tx.complianceDocument.updateMany({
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
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/compliance`);
  return actionOk(DECISION_MESSAGE[decision]);
}

/**
 * Foto del documento (licencia, póliza…). Pasa por la misma tubería que las demás fotos (cuarentena y reconstrucción
 * de imágenes) y no cuenta para el tope de documentos del plan (ADR-086). Uno verificado vuelve a «Pendiente», como al
 * editarlo: la verificación se hizo sin esta foto. La foto anterior no se borra; queda su id en la auditoría.
 */
export async function uploadCompliancePhotoAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.manage");
  await requireModuleEnabled(tenant.id, "compliance");

  const limit = await enforceRateLimit({ scope: "attachment.upload", key: `${tenant.id}:${user.id}`, limit: 20, windowSeconds: 60 });
  if (!limit.allowed) return actionError("Demasiadas fotos seguidas. Espere un minuto e intente de nuevo.");

  const db = getDb();
  const doc = await db.complianceDocument.findFirst({
    where: { id: toRecordId(formData.get("documentId")), tenantId: tenant.id },
    select: { id: true, status: true, fileAttachmentId: true },
  });
  if (!doc) return actionError("El documento no existe.");
  if (doc.status === "REEMPLAZADO") return actionError("Un documento reemplazado no se edita.");

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return actionError("Elija una foto.");
  // Los PDF no se admiten: aquí ni se reciben. El contenido real lo comprueba `validateUploadedFile`.
  if (!file.type.startsWith("image/")) return actionError("Solo se pueden adjuntar fotos (JPG, PNG o WebP).");

  let validated: Awaited<ReturnType<typeof validateUploadedFile>>;
  try {
    validated = await validateUploadedFile(file);
  } catch (error) {
    if (error instanceof UploadRejectedError) return actionError(error.message);
    throw error;
  }
  const { filename, buffer, mimeType } = validated;
  const result = await processUploadThroughPipeline({
    tenantId: tenant.id,
    uploadedById: user.id,
    filename,
    mimeType,
    buffer,
    targetKey: `tenants/${tenant.slug}/compliance/${doc.id}/${Date.now()}-${randomUUID().slice(0, 8)}-${filename}`,
  });
  if (result.verdict === "INFECTED") return actionError("El antivirus bloqueó el archivo. Tome otra foto.");

  const reverify = VERIFIED_STATES.includes(doc.status);
  const saved = await db.$transaction(async (tx) => {
    const updated = await tx.complianceDocument.updateMany({
      where: { id: doc.id, tenantId: tenant.id, status: doc.status, fileAttachmentId: doc.fileAttachmentId },
      data: {
        fileAttachmentId: result.fileAttachmentId,
        ...(reverify ? { status: "PENDIENTE" as const, verifiedById: null, verifiedAt: null, validationSource: null } : {}),
      },
    });
    if (updated.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "compliance.document.photo",
      entity: "ComplianceDocument",
      entityId: doc.id,
      before: { status: doc.status, fileAttachmentId: doc.fileAttachmentId },
      after: { status: reverify ? "PENDIENTE" : doc.status, fileAttachmentId: result.fileAttachmentId, filename, verdict: result.verdict },
    }, tx);
    return true;
  });
  if (!saved) return actionError("El documento cambió mientras subía la foto. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}`, "layout");
  const received = result.objectKey ? "Foto adjuntada." : "Foto recibida: se podrá ver cuando termine la revisión de seguridad.";
  return actionOk(reverify ? `${received} El documento vuelve a Pendiente: hay que verificarlo de nuevo.` : received);
}
