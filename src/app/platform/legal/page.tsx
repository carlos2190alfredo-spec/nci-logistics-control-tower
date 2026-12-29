import Link from "next/link";
import { ScrollText } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { Card, CardHeader, ConfirmSubmit, PageHeader, ServerForm, TextArea } from "@/components/ui";
import { LEGAL_KINDS, LEGAL_PAGES, MAX_LEGAL_BODY } from "@/lib/legal";
import { requirePlatformRole } from "@/lib/server/auth";
import { publishLegalDocumentAction } from "@/lib/server/legal-actions";
import { getLegalDocument } from "@/lib/server/legal-data";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";
import { formatDate, sentence } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Textos legales", robots: { index: false } };

export default async function PlatformLegalPage() {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const documents = await Promise.all(LEGAL_KINDS.map(async (kind) => ({ kind, published: await getLegalDocument(kind) })));

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: "Plataforma", href: "/platform" }, { label: "Textos legales" }]}
          description="Privacidad y términos que ve cualquier persona, con o sin cuenta."
          title="Textos legales"
        />

        {documents.map(({ kind, published }) => (
          <Card key={kind}>
            <CardHeader
              actions={
                <Link className="text-sm font-semibold underline underline-offset-2" href={LEGAL_PAGES[kind].path}>
                  Ver la página pública
                </Link>
              }
              description={
                published
                  ? sentence(`Versión ${published.version}, publicada el ${formatDate(published.publishedAt)}`)
                  : "Sin publicar: la página dice que el texto está pendiente y no hay enlaces hacia ella."
              }
              icon={<ScrollText />}
              title={LEGAL_PAGES[kind].title}
            />
            <div className="mt-4">
              <ServerForm action={publishLegalDocumentAction} className="grid gap-3" resetOnSuccess={false} testId={`legal-${kind}`}>
                <input name="kind" type="hidden" value={kind} />
                <TextArea
                  defaultValue={published?.body ?? ""}
                  help="Texto plano: separe los párrafos con una línea en blanco. No se interpreta HTML."
                  label="Texto"
                  maxLength={MAX_LEGAL_BODY}
                  name="body"
                  required
                  rows={16}
                />
                <ConfirmSubmit
                  confirmLabel="Sí, publicar"
                  label="Publicar"
                  message={`¿Publicar «${LEGAL_PAGES[kind].title}»? El texto queda visible para cualquiera como versión nueva.`}
                  triggerVariant="primary"
                  variant="primary"
                />
              </ServerForm>
            </div>
          </Card>
        ))}
      </div>
    </AppShell>
  );
}
