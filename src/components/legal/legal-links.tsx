import Link from "next/link";
import { LEGAL_PAGES } from "@/lib/legal";
import { getPublishedLegalKinds } from "@/lib/server/legal-data";
import { cn } from "@/lib/utils";

/** Enlaces a los textos legales. Solo aparecen los que tienen texto publicado. */
export async function LegalLinks({ className }: { className?: string }) {
  const kinds = await getPublishedLegalKinds();
  if (kinds.length === 0) return null;
  return (
    <nav aria-label="Textos legales" className={cn("flex flex-wrap justify-center gap-x-4 text-xs", className)}>
      {kinds.map((kind) => (
        <Link
          className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-2 hover:text-foreground"
          href={LEGAL_PAGES[kind].path}
          key={kind}
        >
          {LEGAL_PAGES[kind].title}
        </Link>
      ))}
    </nav>
  );
}
