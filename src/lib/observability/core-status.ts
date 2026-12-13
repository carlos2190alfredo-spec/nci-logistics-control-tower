import type { HealthSummary } from "@/lib/observability/health";

/** Lo que no puede faltar para trabajar: base de datos y almacenamiento. */
const CORE = ["postgresql", "prisma", "storage", "minio"];

/** Estado sin contar antivirus ni reconstrucción de imágenes (INT-01). Sin ningún chequeo central, no es saludable. */
export function coreStatus(summary: HealthSummary): HealthSummary["status"] {
  const core = summary.checks.filter((check) => CORE.includes(check.name));
  return core.length > 0 && core.every((check) => check.status !== "UNHEALTHY") ? "HEALTHY" : "UNHEALTHY";
}
