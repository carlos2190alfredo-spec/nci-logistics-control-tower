import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { LEGAL_PAGES, legalParagraphs, type LegalKind } from "@/lib/legal";
import { getLegalDocument } from "@/lib/server/legal-data";
import { formatDate } from "@/lib/utils";

/** Página pública de un texto legal: sin sesión, con el último texto publicado como párrafos planos. */
export async function LegalPage({ kind }: { kind: LegalKind }) {
  const published = await getLegalDocument(kind);
  return (
    <main className="min-h-screen bg-paper px-4 py-10 text-ink" id="contenido-principal">
      <article className="mx-auto w-full max-w-2xl">
        <Link className="mb-6 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink" href="/">
          <ArrowLeft aria-hidden className="size-4" />
          Volver al inicio
        </Link>
        <h1 className="font-display text-3xl leading-tight font-black tracking-tight">{LEGAL_PAGES[kind].title}</h1>
        {published ? (
          <>
            <p className="mt-2 text-xs text-ink-muted">
              Versión {published.version} · publicada el {formatDate(published.publishedAt)}
            </p>
            <div className="mt-6 grid gap-4 text-sm leading-7">
              {legalParagraphs(published.body).map((paragraph, index) => (
                <p className="break-words whitespace-pre-line" key={index}>
                  {paragraph}
                </p>
              ))}
            </div>
          </>
        ) : (
          <p className="mt-6 text-sm leading-7">El texto está pendiente de publicación.</p>
        )}
      </article>
    </main>
  );
}
