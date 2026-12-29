import { Download } from "lucide-react";
import { buttonStyles } from "@/components/ui/button-styles";
import { PERIOD_KEYS, PERIOD_LABELS } from "@/lib/finance/period";

const control = "min-h-10 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground";

/**
 * Descarga de un periodo: un formulario GET hacia la exportación, sin JavaScript. Las fechas del rango son días de
 * Panamá; la exportación rechaza un periodo mal escrito en lugar de entregar todo.
 */
export function PeriodDownloadForm({ action, help, label = "Descargar CSV" }: { action: string; help: string; label?: string }) {
  return (
    <form action={action} className="grid gap-2" method="get">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm text-foreground">
          Periodo
          <select className={control} defaultValue="todo" name="periodo">
            {PERIOD_KEYS.map((key) => (
              <option key={key} value={key}>
                {PERIOD_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm text-foreground">
          Desde
          <input className={control} name="desde" type="date" />
        </label>
        <label className="grid gap-1 text-sm text-foreground">
          Hasta
          <input className={control} name="hasta" type="date" />
        </label>
        <button className={buttonStyles({ variant: "outline", size: "md" })} type="submit">
          <Download aria-hidden className="size-4" />
          {label}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{help}</p>
    </form>
  );
}
