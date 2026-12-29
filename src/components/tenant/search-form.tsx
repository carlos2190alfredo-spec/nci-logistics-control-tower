import Link from "next/link";
import { buttonStyles } from "@/components/ui/button-styles";

/**
 * Buscador de una lista: un formulario GET, así el texto queda en la URL y funciona sin JavaScript. `keep` conserva
 * los parámetros que ya elegían qué se ve (pestaña, fase o vista); la página vuelve a la primera.
 */
export function SearchForm({
  action,
  label,
  placeholder,
  query,
  keep = {},
}: {
  action: string;
  label: string;
  placeholder: string;
  query: string;
  keep?: Record<string, string | null | undefined>;
}) {
  const kept = Object.entries(keep).filter((entry): entry is [string, string] => Boolean(entry[1]));
  const clearHref = kept.length ? `${action}?${new URLSearchParams(kept)}` : action;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2" method="get">
      {kept.map(([key, value]) => (
        <input key={key} name={key} type="hidden" value={value} />
      ))}
      <input
        aria-label={label}
        className="min-h-10 w-full max-w-xs rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
        defaultValue={query}
        key={query}
        maxLength={200}
        name="q"
        placeholder={placeholder}
        type="search"
      />
      <button className={buttonStyles({ variant: "outline", size: "md" })} type="submit">
        Buscar
      </button>
      {query ? (
        <Link className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline" href={clearHref}>
          Quitar búsqueda
        </Link>
      ) : null}
    </form>
  );
}
