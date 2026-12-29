import Link from "next/link";
import { cn } from "@/lib/utils";
import { DISPATCH_PHASES, type DispatchPhaseKey } from "@/lib/domain/dispatch-phase";

const toneClasses = {
  warning: "text-warning",
  info: "text-primary",
  success: "text-success",
  danger: "text-danger",
} as const;

/**
 * Tablero de despacho por fases (Fase 2, ADR-039): seis fases con su conteo; cada una filtra
 * la lista de viajes activos con `?fase=`. Son enlaces (funciona sin JavaScript y se puede compartir).
 * `prefetch={false}`: cada variante es una página dinámica con consultas pesadas; precargar las siete a la vez
 * disparaba decenas de peticiones `_rsc` por visita (recorrido del 2026-12-05).
 */
export function DispatchPhaseTabs({
  basePath,
  counts,
  active,
  search = "",
}: {
  basePath: string;
  counts: Record<DispatchPhaseKey, number>;
  active: DispatchPhaseKey | null;
  /** Búsqueda en curso: cambiar de fase no la borra. */
  search?: string;
}) {
  const query = search ? `q=${encodeURIComponent(search)}` : "";
  const total = DISPATCH_PHASES.reduce((sum, phase) => sum + counts[phase.key], 0);
  const item = "flex min-h-14 flex-col justify-center rounded-lg border px-3 py-2 text-left transition-colors";
  return (
    <nav aria-label="Fases de despacho" className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
      <Link
        aria-current={active === null ? "page" : undefined}
        className={cn(item, active === null ? "border-primary bg-primary/5" : "border-border bg-surface hover:bg-muted")}
        href={query ? `${basePath}?${query}` : basePath}
        prefetch={false}
      >
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Todos</span>
        <span className="text-xl font-bold tabular-nums text-foreground">{total}</span>
      </Link>
      {DISPATCH_PHASES.map((phase) => {
        const isActive = active === phase.key;
        const count = counts[phase.key];
        return (
          <Link
            aria-current={isActive ? "page" : undefined}
            className={cn(item, isActive ? "border-primary bg-primary/5" : "border-border bg-surface hover:bg-muted", count === 0 && !isActive && "border-dashed")}
            href={`${basePath}?fase=${phase.key}${query ? `&${query}` : ""}`}
            key={phase.key}
            prefetch={false}
            title={phase.hint}
          >
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{phase.label}</span>
            <span className={cn("text-xl font-bold tabular-nums", count > 0 ? toneClasses[phase.tone] : "text-foreground")}>{count}</span>
          </Link>
        );
      })}
    </nav>
  );
}
