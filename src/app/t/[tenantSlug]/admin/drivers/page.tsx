import { escapeLikePattern } from "@/lib/server/like";
import Link from "next/link";
import { PlusCircle, Truck } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import { CsvImportPanel } from "@/components/import/csv-import-panel";
import {
  Card,
  CardHeader,
  DataTable,
  PageHeader,
  Pagination,
  SearchToolbar,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { parsePagination, paginatedResult, buildPageUrl } from "@/lib/pagination/parse";
import type { Prisma } from "@/generated/prisma";

export const dynamic = "force-dynamic";
export const metadata = { title: "Conductores", robots: { index: false } };

export default async function TenantDriversPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.view");
  const pg = parsePagination(await searchParams, {
    defaultPageSize: 20,
    filterKeys: ["status"],
  });

  const db = getDb();
  const where: Prisma.DriverWhereInput = { tenantId: tenant.id };

  if (pg.search) {
    where.OR = [
      { name: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
      { code: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
      { license: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
    ];
  }
  if (pg.filters.status) {
    where.status = pg.filters.status;
  }

  const [drivers, total] = await Promise.all([
    db.driver.findMany({
      where,
      include: { user: { select: { name: true, email: true } }, _count: { select: { trips: true } } },
      orderBy: { name: "asc" },
      skip: pg.skip,
      take: pg.take,
    }),
    db.driver.count({ where }),
  ]);

  const canManage = hasPermission(membership.role, "tenant.drivers.manage");
  const result = paginatedResult(drivers, total, pg);
  const basePath = `/t/${tenantSlug}/admin/drivers`;

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Conductores" },
          ]}
          description={`${total} conductor(es) registrados.`}
          title="Conductores"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <SearchToolbar
            filters={[
              {
                key: "status",
                label: "Estado",
                options: [
                  { value: "AVAILABLE", label: "Disponible" },
                  { value: "ON_TRIP", label: "En viaje" },
                  { value: "OFF_DUTY", label: "Fuera de servicio" },
                  { value: "INACTIVE", label: "Inactivo" },
                ],
              },
            ]}
            placeholder="Buscar por nombre, código o licencia..."
          />
          {canManage ? (
            <Link className={buttonStyles({ variant: "primary" })} href={`${basePath}/new`}>
              <PlusCircle aria-hidden className="size-4" />
              Crear conductor
            </Link>
          ) : null}
        </div>

        <CsvImportPanel canImport={canManage} kind="drivers" tenantSlug={tenantSlug} />

        <Card>
          <CardHeader description="Conductores de la empresa con su estado y viajes." icon={<Truck />} title="Conductores" />
          <div className="mt-4">
            <DataTable caption="Conductores de la empresa">
              <TableHead>
                <tr>
                  <TableHeaderCell>Nombre</TableHeaderCell>
                  <TableHeaderCell>Código</TableHeaderCell>
                  <TableHeaderCell>Licencia</TableHeaderCell>
                  <TableHeaderCell>Estado</TableHeaderCell>
                  <TableHeaderCell>Usuario vinculado</TableHeaderCell>
                  <TableHeaderCell className="text-right">Viajes</TableHeaderCell>
                  <TableHeaderCell><span className="sr-only">Acciones</span></TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {drivers.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-semibold">{d.name}</TableCell>
                    <TableCell><code className="text-xs">{d.code}</code></TableCell>
                    <TableCell>{d.license}</TableCell>
                    <TableCell>
                      <StatusBadge
                        label={d.status === "AVAILABLE" ? "Disponible" : d.status === "ON_TRIP" ? "En viaje" : d.status === "OFF_DUTY" ? "Fuera de servicio" : "Inactivo"}
                        tone={d.status === "AVAILABLE" ? "success" : d.status === "ON_TRIP" ? "progress" : "neutral"}
                      />
                    </TableCell>
                    <TableCell>{d.user ? d.user.email : "—"}</TableCell>
                    <TableCell className="text-right" numeric>{d._count.trips}</TableCell>
                    <TableCell>
                      {canManage ? (
                        <div className="flex items-center gap-3">
                          <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href={`${basePath}/${d.id}/edit`}>
                            Editar
                          </Link>
                          <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href={`${basePath}/${d.id}/schedule`}>
                            Horario
                          </Link>
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={(p) => buildPageUrl(basePath, pg, p)}
              hasNext={result.hasNext}
              hasPrev={result.hasPrev}
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
              totalPages={result.totalPages}
            />
          </div>
        </Card>
      </div>
    </TenantShell>
  );
}
