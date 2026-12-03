import Link from "next/link";
import { CheckCircle2, TriangleAlert, Siren } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import type { AttentionItem } from "@/lib/domain/attention";
import { cn } from "@/lib/utils";

/**
 * «Requiere atención hoy» (ADR-039): lo que merece una acción humana ahora, ya ordenado por
 * urgencia (`buildAttentionItems`). Cada fila lleva a la pantalla donde se resuelve.
 */
const VISIBLE_ITEMS = 5;

export function AttentionInbox({ items: allItems, base }: { items: AttentionItem[]; base: string }) {
  const items = allItems.slice(0, VISIBLE_ITEMS);
  const hidden = allItems.length - items.length;
  return (
    <Card data-testid="attention-inbox">
      <CardHeader
        description={items.length ? `${allItems.length} por atender, ordenados por urgencia.` : "Nada urgente ahora mismo."}
        icon={items.length ? <Siren /> : <CheckCircle2 />}
        title="Requiere atención hoy"
      />
      {items.length ? (
        <ul className="mt-4 grid gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                className={cn(
                  "flex items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted",
                  item.severity === "critical" ? "border-danger/40 bg-danger-soft" : "border-border bg-surface",
                )}
                href={`${base}${item.path}`}
              >
                <TriangleAlert aria-hidden className={cn("mt-0.5 size-4 shrink-0", item.severity === "critical" ? "text-danger" : "text-warning")} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">
                    {item.severity === "critical" ? <span className="sr-only">Crítico: </span> : null}
                    {item.title}
                  </span>
                  <span className="block text-xs text-muted-foreground">{item.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {hidden > 0 ? (
        <p className="mt-3 text-xs text-muted-foreground" data-testid="attention-hidden">
          +{hidden} más. Use las fases de arriba para ver el resto.
        </p>
      ) : null}
    </Card>
  );
}
