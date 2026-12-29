/**
 * Recordatorios por correo de vencimientos (bloque E). PURO: qué toca avisar hoy y con qué texto.
 *
 * Cada recordatorio tiene una etapa; lo enviado queda en `expiry_reminders` (registro, fecha límite y etapa) y no se
 * repite. Si la fecha cambia (renovación, nuevo servicio) es otro recordatorio.
 */
import type { ComplianceEntityType } from "@/generated/prisma";
import { computeExpiry } from "@/lib/compliance/expiry";
import { ATTENTION_LIMITS, nextContainerDeadline, type AttentionContainer } from "@/lib/domain/attention";
import type { TenantPermission } from "@/lib/domain/tenant-permissions";
import { serviceDueSummary, type ServiceDue } from "@/lib/fleet/service-due";
import { daysFromTo, eventDay, tenantLocalDate } from "@/lib/datetime";
import { complianceEntityLabel } from "@/lib/ui/compliance";
import { formatEventDay } from "@/lib/utils";

export type ReminderCategory = "documents" | "services" | "containers";

/** Quién recibe cada clase de vencimiento: quien puede resolverlo. */
export const REMINDER_PERMISSION: Record<ReminderCategory, TenantPermission> = {
  documents: "tenant.compliance.manage",
  services: "tenant.maintenance.manage",
  containers: "tenant.containers.manage",
};

export type ReminderItem = {
  category: ReminderCategory;
  subjectType: string;
  subjectId: string;
  /** Día límite `YYYY-MM-DD`. */
  dueOn: string;
  stage: string;
  line: string;
};

/** Apagado por defecto: solo un `true` literal lo enciende. */
export function readExpiryReminderPref(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && (value as Record<string, unknown>).emailExpiryReminders === true);
}

export const reminderKey = (item: Pick<ReminderItem, "subjectType" | "subjectId" | "dueOn" | "stage">) =>
  `${item.subjectType}|${item.subjectId}|${item.dueOn}|${item.stage}`;

/** Un documento avisa en cada uno de sus propios plazos (`alertDaysBefore`) y una vez cuando ya venció. */
export function documentReminder(
  document: { id: string; name: string; entityType: ComplianceEntityType; expiresAt: Date | null; alertDaysBefore: number[] },
  now: Date,
): ReminderItem | null {
  const { expiresAt } = document;
  const expiry = computeExpiry({ expiresAt, alertDaysBefore: document.alertDaysBefore, now });
  if (!expiresAt || (expiry.derived !== "VENCIDO" && expiry.derived !== "PROXIMO_A_VENCER")) return null;
  const expired = expiry.derived === "VENCIDO";
  return {
    category: "documents",
    subjectType: "compliance_document",
    subjectId: document.id,
    dueOn: eventDay(expiresAt),
    stage: expired ? "overdue" : `d${expiry.crossedThreshold}`,
    line: `Documento «${document.name}» (${complianceEntityLabel[document.entityType]}): ${expired ? "venció" : "vence"} el ${formatEventDay(expiresAt)}.`,
  };
}

/**
 * Un servicio avisa cuando está por vencer y otra vez cuando vence. Si solo se declaró por kilómetros no hay fecha:
 * la etapa lleva el km, para que el siguiente ciclo vuelva a avisar.
 */
export function serviceReminder(due: ServiceDue, subjectId: string): ReminderItem {
  const asset = due.assetType === "VEHICULO" ? "vehículo" : "equipo";
  return {
    category: "services",
    subjectType: "maintenance_service",
    subjectId,
    dueOn: due.dueAt ? due.dueAt.toISOString().slice(0, 10) : "1970-01-01",
    stage: due.dueKm === null ? due.state : `${due.state}:${due.dueKm}km`,
    line: `Servicio del ${asset} ${due.assetCode}: ${serviceDueSummary(due).toLowerCase()}.`,
  };
}

/** El límite de retiro o devolución pendiente: desde unos días antes y una vez cuando ya pasó. */
export function containerReminder(container: AttentionContainer, now: Date): ReminderItem | null {
  const deadline = nextContainerDeadline(container);
  if (!deadline) return null;
  const days = daysFromTo(tenantLocalDate(now), eventDay(deadline.date));
  if (days > ATTENTION_LIMITS.containerDueDays) return null;
  return {
    category: "containers",
    subjectType: deadline.what === "Retiro" ? "container_pickup" : "container_return",
    subjectId: container.id,
    dueOn: eventDay(deadline.date),
    stage: days < 0 ? "overdue" : "soon",
    line: `Contenedor ${container.containerNumber ?? container.reference}: ${deadline.what.toLowerCase()} ${days < 0 ? "vencido" : "vence"} el ${formatEventDay(deadline.date)}.`,
  };
}

/** Líneas como mucho en un correo; el resto se cuenta. */
export const REMINDER_MAX_LINES = 40;

export function reminderParagraphs(items: readonly Pick<ReminderItem, "line">[]): string[] {
  const lines = items.slice(0, REMINDER_MAX_LINES).map((item) => item.line);
  const rest = items.length - lines.length;
  return [...lines, ...(rest > 0 ? [`Y ${rest} más.`] : []), "Revíselos en la plataforma."];
}
