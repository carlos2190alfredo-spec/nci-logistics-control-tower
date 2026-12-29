import { Inbox } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { Card, CardHeader, EmptyState, PageHeader, Pagination, SegmentedLinks } from "@/components/ui";
import { RequestCard } from "@/components/tenant/request-card";
import { SearchForm } from "@/components/tenant/search-form";
import { requireTenantPermission } from "@/lib/server/auth";
import { parsePagination } from "@/lib/pagination/parse";
import { getTenantClosedRequestsPage, getTenantRequests } from "@/lib/server/tenant-dashboard-data";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";

export const metadata = { title: "Solicitudes" };

export const dynamic = "force-dynamic";

export default async function TenantRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const query = await searchParams;
  const closed = query.ver === "cerradas";
  const viewer = { tenantId: tenant.id, role: membership.role };
  const { page, search } = parsePagination(query);
  const closedPage = closed ? await getTenantClosedRequestsPage(viewer, page, search) : null;
  const requests = closedPage ? closedPage.requests : await getTenantRequests(viewer, search);
  const basePath = `/t/${tenantSlug}/requests`;

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Solicitudes" },
          ]}
          description={
            search
              ? `${closedPage ? closedPage.total : requests.length} solicitud(es) coinciden con la búsqueda.`
              : closedPage
              ? `${closedPage.total} solicitud(es) rechazada(s) o cancelada(s).`
              : requests.length === 0
                ? "No hay solicitudes pendientes en este momento."
                : `${requests.length} solicitud(es) por atender.`
          }
          title="Solicitudes de cliente"
        />

        <SegmentedLinks
          items={[
            { href: basePath, label: "Pendientes", active: !closed },
            { href: `${basePath}?ver=cerradas`, label: "Rechazadas y canceladas", active: closed },
          ]}
          label="Estado de las solicitudes"
        />

        <SearchForm
          action={basePath}
          keep={{ ver: closed ? "cerradas" : null }}
          label="Buscar solicitudes"
          placeholder="Referencia, cliente, ruta o contenedor"
          query={search}
        />

        <Card>
          <CardHeader
            description={closed ? "Solo consulta: ya no admiten cambios." : "Nuevas solicitudes del portal por convertir en viaje."}
            icon={<Inbox />}
            title={closed ? "Rechazadas y canceladas" : "Pendientes"}
          />
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {requests.length ? (
              requests.map((request, i) => (
                <RequestCard index={i} key={request.id} request={request} tenantSlug={tenantSlug} role={membership.role} />
              ))
            ) : (
              <div className="col-span-full">
                <EmptyState
                  description={
                    search
                      ? "Revise lo escrito o quite la búsqueda."
                      : closed
                        ? "No se ha rechazado ni cancelado ninguna solicitud."
                        : "Las solicitudes creadas por sus clientes aparecerán aquí."
                  }
                  icon={<Inbox />}
                  title={search ? "Sin resultados" : closed ? "Sin solicitudes cerradas" : "No hay solicitudes pendientes"}
                />
              </div>
            )}
          </div>
          {closedPage ? (
            <div className="mt-4">
              <Pagination
                buildUrl={(target) => `${basePath}?ver=cerradas&${search ? `q=${encodeURIComponent(search)}&` : ""}page=${target}`}
                hasNext={closedPage.page < closedPage.pageCount}
                hasPrev={closedPage.page > 1}
                page={closedPage.page}
                pageSize={closedPage.pageSize}
                total={closedPage.total}
                totalPages={closedPage.pageCount}
              />
            </div>
          ) : null}
        </Card>
      </div>
    </AppShell>
  );
}
