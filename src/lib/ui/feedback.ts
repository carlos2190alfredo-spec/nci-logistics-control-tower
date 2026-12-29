/**
 * Comentarios de empresas: etiquetas, tonos y cuentas. Una sola fuente para las pantallas de la empresa y de la
 * plataforma, para que ningún estado se quede sin opción en una de las dos (así se perdía «No se arreglará»).
 */
import type { FeedbackStatus, FeedbackType } from "@/generated/prisma";
import type { StatusTone } from "@/lib/ui/status";

export const FEEDBACK_STATUSES: readonly { value: FeedbackStatus; label: string; tone: StatusTone }[] = [
  { value: "SUBMITTED", label: "Enviado", tone: "info" },
  { value: "IN_REVIEW", label: "En revisión", tone: "warning" },
  { value: "ACKNOWLEDGED", label: "Reconocido", tone: "neutral" },
  { value: "IN_PROGRESS", label: "En progreso", tone: "progress" },
  { value: "RESOLVED", label: "Resuelto", tone: "success" },
  { value: "CLOSED", label: "Cerrado", tone: "neutral" },
  { value: "WONT_FIX", label: "No se arreglará", tone: "danger" },
];

export const FEEDBACK_TYPES: readonly { value: FeedbackType; label: string; tone: StatusTone }[] = [
  { value: "BUG", label: "Falla", tone: "danger" },
  { value: "FEATURE_REQUEST", label: "Mejora", tone: "info" },
  { value: "UX", label: "Facilidad de uso", tone: "neutral" },
  { value: "PERFORMANCE", label: "Rendimiento", tone: "warning" },
  { value: "INTEGRATION", label: "Integración", tone: "neutral" },
  { value: "OTHER", label: "Otro", tone: "neutral" },
];

export const FEEDBACK_PRIORITIES = [
  { value: "HIGH", label: "Alta", tone: "danger" },
  { value: "MEDIUM", label: "Media", tone: "warning" },
  { value: "LOW", label: "Baja", tone: "neutral" },
] as const satisfies readonly { value: string; label: string; tone: StatusTone }[];

export const OPEN_FEEDBACK_STATUSES: FeedbackStatus[] = ["SUBMITTED", "IN_REVIEW", "ACKNOWLEDGED", "IN_PROGRESS"];

const badge = (list: readonly { value: string; label: string; tone: StatusTone }[], value: string) =>
  list.find((item) => item.value === value) ?? { value, label: value, tone: "neutral" as const };

export const feedbackStatusBadge = (value: string) => badge(FEEDBACK_STATUSES, value);
export const feedbackTypeBadge = (value: string) => badge(FEEDBACK_TYPES, value);
export const feedbackPriorityBadge = (value: string) => badge(FEEDBACK_PRIORITIES, value);

export const isFeedbackStatus = (value: string): value is FeedbackStatus => FEEDBACK_STATUSES.some((item) => item.value === value);
export const isFeedbackType = (value: string): value is FeedbackType => FEEDBACK_TYPES.some((item) => item.value === value);
export const isFeedbackPriority = (value: string) => FEEDBACK_PRIORITIES.some((item) => item.value === value);

/** Abiertos, resueltos y descartados a partir de la cuenta por estado: las tres suman el total. */
export function summarizeFeedback(rows: readonly { status: FeedbackStatus; _count: number }[]) {
  const sum = (match: (status: FeedbackStatus) => boolean) => rows.filter((row) => match(row.status)).reduce((acc, row) => acc + row._count, 0);
  return {
    total: sum(() => true),
    open: sum((status) => OPEN_FEEDBACK_STATUSES.includes(status)),
    resolved: sum((status) => status === "RESOLVED" || status === "CLOSED"),
    declined: sum((status) => status === "WONT_FIX"),
  };
}
