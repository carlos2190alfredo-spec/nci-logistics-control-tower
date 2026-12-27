import { History } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  buttonStyles,
} from "@/components/ui";
import { ExportCsvButton } from "@/components/tenant/export-csv-button";
import { requireTenantPermission } from "@/lib/server/auth";
import { parsePagination } from "@/lib/pagination/parse";
import { getTenantClosedTripsPage } from "@/lib/server/tenant-dashboard-data";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel, tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { formatDateShort } from "@/lib/utils";

export const metadata = { title: "Historial" };

export const dynamic = "force-dynamic";

export default async function TenantHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const query = parsePagination(await searchParams);
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const { trips, total, page, pageCount, pageSize } = await getTenantClosedTripsPage(
    { tenantId: tenant.id, role: membership.role },
    { page: query.page, search: query.search },
  );
  const base = `/t/${tenantSlug}/history`;
  const pageUrl = (target: number) =>
    `${base}?${new URLSearchParams({ ...(query.search ? { q: query.search } : {}), page: String(target) })}`;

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
              href={`/api/t/${tenantSlug}/export/trips`}
              label="Exportar viajes"
            />
          }
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Historial" },
          ]}
          description={
            total === 0
              ? query.search
                ? "Ningún servicio cerrado coincide con la búsqueda."
                : "Aún no hay servicios cerrados."
              : `${total} servicio(s) cerrado(s) o cancelado(s).`
          }
          title="Historial de servicios"
        />

        <Card>
          <CardHeader
            description="Servicios cerrados o cancelados."
            icon={<History />}
            title="Servicios"
          />
          <form action={base} className="mt-4 flex flex-wrap items-center gap-2" method="get">
            <input
              aria-label="Buscar por referencia"
              className="min-h-10 w-full max-w-xs rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
              defaultValue={query.search}
              maxLength={200}
              name="q"
              placeholder="Referencia del viaje"
              type="search"
            />
            <button className={buttonStyles({ variant: "outline", size: "md" })} type="submit">
              Buscar
            </button>
          </form>
          <div className="mt-4 overflow-x-auto">
            {trips.length ? (
              <DataTable caption="Historial de servicios cerrados">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Referencia</TableHeaderCell>
                    <TableHeaderCell>Cliente</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                    <TableHeaderCell>Programado</TableHeaderCell>
                    <TableHeaderCell>Entrega</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {trips.map((trip) => (
                    <TableRow key={trip.id}>
                      <TableCell className="font-mono font-semibold text-foreground">
                        {trip.reference}
                      </TableCell>
                      <TableCell>{trip.customerAccount.name}</TableCell>
                      <TableCell>
                        <StatusBadge
                          label={tripStatusLabel[trip.status]}
                          tone={tripStatusTone[trip.status]}
                        />
                      </TableCell>
                      <TableCell numeric>{formatDateShort(trip.scheduledAt)}</TableCell>
                      <TableCell>
                        {trip.documents.length ? (
                          <div className="flex flex-wrap gap-2">
                            {trip.documents.map((document, index) => (
                              // <a> y no <Link>: cada apertura queda auditada, no debe precargarse.
                              <a
                                className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline"
                                href={`/api/t/${tenantSlug}/evidence/${document.id}`}
                                key={document.id}
                                rel="noopener noreferrer"
                                target="_blank"
                              >
                                {!document.proofId
                                  ? `Foto adjunta ${index + 1}`
                                  : document.mimeType === "application/pdf"
                                    ? "Descargar POD"
                                    : `Ver evidencia ${index + 1}`}
                              </a>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState icon={<History />} title={query.search ? "Sin resultados" : "Aún no hay servicios cerrados"} />
            )}
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={pageUrl}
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
