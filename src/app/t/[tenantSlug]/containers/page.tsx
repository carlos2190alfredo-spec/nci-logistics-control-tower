import Link from "next/link";
import { Container as ContainerIcon, Clock, TriangleAlert, Boxes, Plus } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  Collapsible,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  Pagination,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  ServerForm,
} from "@/components/ui";
import { ExportCsvButton } from "@/components/tenant/export-csv-button";
import { PeriodDownloadForm } from "@/components/tenant/period-download-form";
import { SearchForm } from "@/components/tenant/search-form";
import { ContainerFields } from "@/components/tenant/container-fields";
import { getCustomerTripOptions } from "@/lib/server/customer-trip-link";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { getContainersPage } from "@/lib/server/container-data";
import { parsePagination } from "@/lib/pagination/parse";
import { createContainerAction } from "@/lib/server/container-actions";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";
import {
  containerOperationLabel,
  containerSizeLabel,
  containerStatusLabel,
  containerStatusTone,
  containerTypeLabel,
  freeTimeRiskLabel,
  freeTimeRiskTone,
} from "@/lib/ui/containers";
import { formatEventDay } from "@/lib/utils";

export const metadata = { title: "Contenedores" };

export const dynamic = "force-dynamic";

export default async function ContainersPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.view");
  if (await isModuleNotInPlan(tenant.id, "containers")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Contenedores" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "containers");

  const query = parsePagination(await searchParams);
  const { rows: containers, counts, total, page, pageCount, pageSize } = await getContainersPage(
    tenant.id,
    query.page,
    new Date(),
    query.search,
  );
  const canManage = hasPermission(membership.role, "tenant.containers.manage");
  const linkOptions = canManage ? await getCustomerTripOptions(tenant.id) : null;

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
              href={`/api/t/${tenantSlug}/export/containers`}
              label="Exportar contenedores"
            />
          }
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Contenedores" },
          ]}
          description="Ciclo de vida de contenedores y control de tiempos (demurrage/detention)."
          title="Contenedores"
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader icon={<Boxes />} title="Total" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.total}</p>
          </Card>
          <Card>
            <CardHeader icon={<ContainerIcon />} title="Activos" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.active}</p>
          </Card>
          <Card>
            <CardHeader icon={<Clock />} title="En riesgo de cargo" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.atRisk}</p>
          </Card>
          <Card>
            <CardHeader icon={<TriangleAlert />} title="Cargo acumulándose" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.accruing}</p>
          </Card>
        </div>

        {linkOptions ? (
          <Collapsible icon={<Plus />} summary="Registrar contenedor" tone="default">
            <ServerForm
              action={createContainerAction.bind(null, tenantSlug)}
              className="grid gap-3 sm:grid-cols-2"
            >
              <ContainerFields options={linkOptions} />
              <Field help="En terminal, desde que está disponible." label="Días libres de demora" min="0" name="demurrageFreeDays" required={false} type="number" />
              <Field help="Con el equipo, desde el gate-out." label="Días libres de detención" min="0" name="detentionFreeDays" required={false} type="number" />
              <div className="sm:col-span-2">
                <SubmitButton>Registrar contenedor</SubmitButton>
              </div>
            </ServerForm>
          </Collapsible>
        ) : null}

        <Card>
          <CardHeader description="Contenedores registrados y su estado." icon={<Boxes />} title="Listado" />
          <div className="mt-4">
            <SearchForm
              action={`/t/${tenantSlug}/containers`}
              label="Buscar contenedores"
              placeholder="Referencia, número, booking o cliente"
              query={query.search}
            />
          </div>
          <div className="mt-4 overflow-x-auto">
            {containers.length ? (
              <DataTable caption="Contenedores">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Referencia</TableHeaderCell>
                    <TableHeaderCell>Operación</TableHeaderCell>
                    <TableHeaderCell>Equipo</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                    <TableHeaderCell>Tiempo libre</TableHeaderCell>
                    <TableHeaderCell>Devolución</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {containers.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <Link
                          className="font-mono font-semibold text-primary hover:underline"
                          href={`/t/${tenantSlug}/containers/${c.id}`}
                        >
                          {c.reference}
                        </Link>
                        {c.containerNumber ? (
                          <span className="block text-xs text-muted-foreground">{c.containerNumber}</span>
                        ) : null}
                      </TableCell>
                      <TableCell>{containerOperationLabel[c.operationType]}</TableCell>
                      <TableCell>
                        {containerSizeLabel[c.size]} · {containerTypeLabel[c.type]}
                      </TableCell>
                      <TableCell>
                        <StatusBadge label={containerStatusLabel[c.status]} tone={containerStatusTone[c.status]} />
                      </TableCell>
                      <TableCell>
                        {c.freeTime ? (
                          <>
                            <StatusBadge
                              label={freeTimeRiskLabel[c.freeTime.risk]}
                              tone={freeTimeRiskTone[c.freeTime.risk]}
                            />
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {c.clocks.current === c.clocks.detention ? "Detención: " : "Demora: "}
                              {c.freeTime.chargeableDays > 0
                                ? `${c.freeTime.chargeableDays} d facturable(s)`
                                : `${c.freeTime.freeDaysRemaining} d libres`}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell numeric>
                        {c.returnDeadline ? formatEventDay(c.returnDeadline) : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState
                description={
                  query.search
                    ? "Revise lo escrito o quite la búsqueda."
                    : "Registre operaciones de contenedores para controlar liberación, retiro, entrega y devolución de vacío."
                }
                icon={<Boxes />}
                title={query.search ? "Sin resultados" : "Sin contenedores registrados"}
              />
            )}
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={(target) =>
                `/t/${tenantSlug}/containers?${query.search ? `q=${encodeURIComponent(query.search)}&` : ""}page=${target}`
              }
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
            description="Cargos por demora, detención y otros, con su cliente, viaje y estado."
            icon={<Clock />}
            title="Descargar cargos de contenedores"
          />
          <div className="mt-4">
            <PeriodDownloadForm
              action={`/api/t/${tenantSlug}/export/container-charges`}
              help="El periodo mira la fecha en que se registró cada cargo (días de Panamá)."
            />
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
