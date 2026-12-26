import { Phone } from "lucide-react";
import { telHref, type SiteEntry } from "@/lib/domain/site-info";

/** Contacto e instrucciones del sitio en la tarjeta del conductor. */
export function TripSiteInfo({ entries, testId }: { entries: SiteEntry[]; testId: string }) {
  if (!entries.length) return null;
  return (
    <section aria-label="Contacto e instrucciones del sitio" className="mt-3 grid gap-3 rounded-xl border border-border bg-surface p-3.5" data-testid={testId}>
      <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
        <Phone aria-hidden className="size-4 text-primary" />
        Contacto e instrucciones del sitio
      </p>
      {entries.map((entry, index) => {
        const href = entry.contactPhone ? telHref(entry.contactPhone) : null;
        return (
          <div className="grid gap-1 text-sm" key={index}>
            {entries.length > 1 ? <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{entry.label}</p> : null}
            {entry.contactName ? <p className="font-semibold text-foreground">{entry.contactName}</p> : null}
            {entry.contactPhone ? (
              href ? (
                <a className="inline-flex min-h-10 items-center font-semibold text-primary underline" href={href}>
                  {entry.contactPhone}
                </a>
              ) : (
                <p className="text-foreground">{entry.contactPhone}</p>
              )
            ) : null}
            {entry.instructions ? <p className="whitespace-pre-line break-words text-muted-foreground">{entry.instructions}</p> : null}
          </div>
        );
      })}
    </section>
  );
}
