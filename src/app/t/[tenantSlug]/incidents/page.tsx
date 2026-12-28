import { TriangleAlert } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { Card, CardHeader, EmptyState, PageHeader, Pagination, SegmentedLinks } from "@/components/ui";
import { IncidentCard } from "@/components/tenant/incident-card";
import { ExportCsvButton } from "@/components/tenant/export-csv-button";
import { canFollowUpIncidents, canReviewCustomerMessage } from "@/lib/domain/incident-followup";
import { requireTenantPermission } from "@/lib/server/auth";
import { parsePagination } from "@/lib/pagination/parse";
import { getTenantIncidentsPage, getTenantPendingMessageCount } from "@/lib/server/tenant-dashboard-data";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";

export const metadata = { title: "Incidencias" };

export const dynamic = "force-dynamic";

export default async function TenantIncidentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const query = await searchParams;
  const view = query.ver === "resueltas" ? "resolved" : query.ver === "revisar" ? "review" : "open";
  const resolved = view === "resolved";
  const viewer = { tenantId: tenant.id, role: membership.role };
  const [{ incidents, total, page, pageCount, pageSize }, toReview] = await Promise.all([
    getTenantIncidentsPage(viewer, parsePagination(query).page, view),
    getTenantPendingMessageCount(viewer),
  ]);
  const basePath = `/t/${tenantSlug}/incidents`;
  const viewQuery = view === "resolved" ? "ver=resueltas" : view === "review" ? "ver=revisar" : "";
  const copy = {
    open: {
      description: total === 0 ? "La operación no registra novedades." : `${total} incidencia(s) abierta(s).`,
      title: "Incidencias abiertas",
      empty: "Todas las incidencias han sido resueltas.",
    },
    resolved: { description: `${total} incidencia(s) resuelta(s).`, title: "Incidencias resueltas", empty: "Todavía no hay incidencias resueltas." },
    review: {
      description: `${total} mensaje(s) para clientes por revisar.`,
      title: "Mensajes por revisar",
      empty: "No hay mensajes pendientes de revisión.",
    },
  }[view];
  const canFollowUp = canFollowUpIncidents(membership.role);
  const canReview = canReviewCustomerMessage(membership.role);

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          actions={
            <ExportCsvButton
              href={`/api/t/${tenantSlug}/export/incidents`}
              label="Exportar incidencias"
            />
          }
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Incidencias" },
          ]}
          description={copy.description}
          title="Incidencias"
        />

        <SegmentedLinks
          items={[
            { href: basePath, label: "Abiertas", active: view === "open" },
            { href: `${basePath}?ver=revisar`, label: toReview ? `Por revisar (${toReview})` : "Por revisar", active: view === "review" },
            { href: `${basePath}?ver=resueltas`, label: "Resueltas", active: resolved },
          ]}
          label="Estado de las incidencias"
        />

        <Card>
          <CardHeader
            description="Reportes internos y visibles al cliente."
            icon={<TriangleAlert />}
            title={copy.title}
          />
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {incidents.length ? (
              incidents.map((incident) => (
                <IncidentCard
                  followUpSlug={canFollowUp ? tenantSlug : undefined}
                  incident={incident}
                  key={incident.id}
                  reviewSlug={canReview ? tenantSlug : undefined}
                />
              ))
            ) : (
              <div className="col-span-full">
                <EmptyState
                  description={copy.empty}
                  icon={<TriangleAlert />}
                  title="Sin incidencias"
                />
              </div>
            )}
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={(target) => `${basePath}?${viewQuery ? `${viewQuery}&` : ""}page=${target}`}
              hasNext={page < pageCount}
              hasPrev={page > 1}
              page={page}
              pageSize={pageSize}
              total={total}
              totalPages={pageCount}
            />
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
