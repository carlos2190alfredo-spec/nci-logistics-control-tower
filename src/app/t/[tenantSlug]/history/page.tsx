import Link from "next/link";
import { Download, History } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Alert,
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
import { PeriodDownloadForm } from "@/components/tenant/period-download-form";
import { HISTORY_STATUSES, parseTripFilters, tripFilterParams } from "@/lib/domain/trip-filters";
import { PERIOD_KEYS, PERIOD_LABELS } from "@/lib/finance/period";
import { assetLabel } from "@/lib/fleet/asset-label";
import { parsePagination } from "@/lib/pagination/parse";
import { requireTenantPermission } from "@/lib/server/auth";
import { getTenantClosedTripsPage, getTripFilterOptions } from "@/lib/server/tenant-dashboard-data";
import { tenantRoleLabel, tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { formatDateShort } from "@/lib/utils";

export const metadata = { title: "Historial" };

export const dynamic = "force-dynamic";

const control = "min-h-10 w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground";

export default async function TenantHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const raw = await searchParams;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const viewer = { tenantId: tenant.id, role: membership.role };
  const filters = parseTripFilters(raw, { history: true });
  const [{ trips, total, page, pageCount, pageSize }, options] = await Promise.all([
    getTenantClosedTripsPage(viewer, { page: parsePagination(raw).page, filters }),
    getTripFilterOptions(viewer),
  ]);

  const base = `/t/${tenantSlug}/history`;
  const chosen = tripFilterParams(filters);
  const filtered = Object.keys(chosen).length > 0;
  const pageUrl = (target: number) => `${base}?${new URLSearchParams({ ...chosen, page: String(target) })}`;
  const downloadUrl = `/api/t/${tenantSlug}/export/trips?${new URLSearchParams({ alcance: "historial", ...chosen })}`;
  const unit = filters.vehicleId ? `v-${filters.vehicleId}` : filters.equipmentId ? `e-${filters.equipmentId}` : "";

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid min-w-0 gap-6 [&>*]:min-w-0">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Historial" },
          ]}
          description={
            total === 0
              ? filtered
                ? "Ningún servicio cerrado coincide con la búsqueda."
                : "Aún no hay servicios cerrados."
              : `${total} servicio(s) cerrado(s) o cancelado(s).`
          }
          title="Historial de servicios"
        />

        {filters.error ? <Alert tone="warning">{filters.error}</Alert> : null}

        <Card>
          <CardHeader
            description="Servicios cerrados o cancelados."
            icon={<History />}
            title="Servicios"
          />
          <form action={base} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" key={JSON.stringify(chosen)} method="get">
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Referencia
              <input
                aria-label="Buscar por referencia"
                className={control}
                defaultValue={filters.search}
                maxLength={200}
                name="q"
                placeholder="Referencia del viaje"
                type="search"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Cliente
              <select className={control} defaultValue={filters.customerId ?? ""} name="cliente">
                <option value="">Todos</option>
                {options.customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Conductor
              <select className={control} defaultValue={filters.driverId ?? ""} name="conductor">
                <option value="">Todos</option>
                {options.drivers.map((driver) => (
                  <option key={driver.id} value={driver.id}>
                    {driver.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Unidad
              <select className={control} defaultValue={unit} name="unidad">
                <option value="">Todas</option>
                <optgroup label="Vehículos">
                  {options.vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={`v-${vehicle.id}`}>
                      {assetLabel(vehicle.code, vehicle.plate)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Equipos">
                  {options.equipment.map((equipment) => (
                    <option key={equipment.id} value={`e-${equipment.id}`}>
                      {assetLabel(equipment.code, equipment.plate)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Estado
              <select className={control} defaultValue={filters.status ?? ""} name="estado">
                <option value="">Cerrados y cancelados</option>
                {HISTORY_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {tripStatusLabel[status]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Periodo (fecha programada)
              <select className={control} defaultValue={filters.period.key} name="periodo">
                {PERIOD_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {PERIOD_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Desde
              <input className={control} defaultValue={filters.period.key === "personalizado" ? (filters.period.fromDay ?? "") : ""} name="desde" type="date" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Hasta
              <input className={control} defaultValue={filters.period.key === "personalizado" ? (filters.period.toDay ?? "") : ""} name="hasta" type="date" />
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
              <button className={buttonStyles({ variant: "outline", size: "md" })} type="submit">
                Buscar
              </button>
              {/* Con un dato que no se entiende no se ofrece la descarga: saldría más de lo pedido. */}
              {total && !filters.error ? (
                <a className={buttonStyles({ variant: "outline", size: "md" })} download href={downloadUrl}>
                  <Download aria-hidden className="size-4" />
                  Descargar este resultado
                </a>
              ) : null}
              {filtered || filters.error ? (
                <Link className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline" href={base}>
                  Quitar filtros
                </Link>
              ) : null}
            </div>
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
                    <TableHeaderCell>Conductor y unidad</TableHeaderCell>
                    <TableHeaderCell>Entrega</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {trips.map((trip) => (
                    <TableRow key={trip.id}>
                      <TableCell className="font-mono font-semibold text-foreground">
                        <Link className="inline-flex min-h-10 items-center text-primary hover:underline" href={`/t/${tenantSlug}/trips/${trip.id}`} prefetch={false}>
                          {trip.reference}
                        </Link>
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
                        {trip.driver?.name ?? "—"}
                        <span className="block text-xs text-muted-foreground">
                          {[trip.vehicle?.code, trip.equipment?.code].filter(Boolean).join(" · ")}
                        </span>
                      </TableCell>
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
              <EmptyState icon={<History />} title={filtered ? "Sin resultados" : "Aún no hay servicios cerrados"} />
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

        <Card>
          <CardHeader
            description="Todos los viajes, abiertos y terminados, con cliente, ruta, conductor, unidad, fechas y estado."
            icon={<Download />}
            title="Exportar viajes"
          />
          <div className="mt-4">
            <PeriodDownloadForm action={`/api/t/${tenantSlug}/export/trips`} help="El periodo mira la fecha programada (días de Panamá)." />
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
