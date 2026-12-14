"use client";

import { useActionState, type ReactNode } from "react";
import type { CopilotResult } from "@/lib/ai/report";
import { SubmitButton } from "@/components/ui";

const priorityLabel = { BAJA: "Prioridad baja", MEDIA: "Prioridad media", ALTA: "Prioridad alta" } as const;

/** Botón de un resumen y, debajo, lo que devolvió (INT-03). El texto se pinta como texto, nunca como HTML. */
export function CopilotTool({
  action,
  tenantSlug,
  children,
}: {
  action: (formData: FormData) => Promise<CopilotResult>;
  tenantSlug: string;
  children: ReactNode;
}) {
  const [result, submit] = useActionState((_: CopilotResult | null, formData: FormData) => action(formData), null);
  return (
    <>
      <form action={submit} className="mt-4">
        <input name="tenantSlug" type="hidden" value={tenantSlug} />
        <SubmitButton variant="outline">{children}</SubmitButton>
      </form>
      <div aria-live="polite" className="mt-3 text-sm">
        {result?.status === "ok" ? (
          <div className="grid gap-2 rounded-lg border border-border bg-surface-sunken/50 p-3">
            <p className="font-medium text-foreground">{result.report.resumen}</p>
            {[
              { title: "Detalle", items: result.report.puntos },
              { title: "Qué hacer", items: result.report.acciones },
            ].map(({ title, items }) =>
              items.length ? (
                <div key={title}>
                  <p className="text-xs font-semibold text-muted-foreground">{title}</p>
                  <ul className="list-disc pl-5 text-foreground">
                    {items.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null,
            )}
            <p className="text-xs text-muted-foreground">
              {priorityLabel[result.report.prioridad]} ·{" "}
              {result.source === "external" ? "Redactado por la IA externa" : "Calculado aquí, sin enviar datos"}
            </p>
            {result.notice ? <p className="text-xs text-warning-strong">{result.notice}</p> : null}
          </div>
        ) : result ? (
          <p className="text-warning-strong">{result.message}</p>
        ) : null}
      </div>
    </>
  );
}
