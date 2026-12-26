import Link from "next/link";
import { Receipt } from "lucide-react";
import { VoidLineForm } from "@/components/finance/billing-forms";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  DataTable,
  EmptyState,
  PageHeader,
  PageNotice,
  Pagination,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import {
  buildPageUrl,
  paginatedResult,
  parsePagination,
} from "@/lib/pagination/parse";
import { requireTenantPermission } from "@/lib/server/auth";
import { getFinancialLines } from "@/lib/server/finance-data";
import { voidFinancialEntryAction } from "@/lib/server/finance-actions";
import { isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { financeLineNotices } from "@/lib/ui/billing-notices";
import { financialCategoryLabel } from "@/lib/ui/finance";
import { tenantRoleLabel } from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Líneas financieras" };

const money = (n: number) =>
  `$${n.toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Líneas financieras registradas, con su anulación auditada (ADR-063). Las anuladas se muestran y no suman. */
export default async function FinanceLinesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const sp = await searchParams;
  const { user, tenant, membership } = await requireTenantPermission(
    tenantSlug,
    "tenant.finance.manage",
  );
  if (await isModuleNotInPlan(tenant.id, "finance")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Rentabilidad" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "finance");
  const canManage = hasPermission(membership.role, "tenant.finance.manage");
  const pg = parsePagination(sp, {
    defaultPageSize: 50,
    filterKeys: ["viaje"],
  });
  const { lines, total } = await getFinancialLines(tenant.id, {
    tripId: pg.filters.viaje,
    skip: pg.skip,
    take: pg.take,
  });
  const result = paginatedResult(lines, total, pg);
  const base = `/t/${tenantSlug}`;
  const filtered = Boolean(pg.filters.viaje);

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6 [&>*]:min-w-0">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: base },
            { label: "Rentabilidad", href: `${base}/finance` },
            { label: "Líneas" },
          ]}
          description="Para corregir un error, anule la línea y registre la correcta. Las anuladas se conservan y no suman."
          title="Líneas financieras"
        />
        <PageNotice code={sp.aviso} messages={financeLineNotices} />
        {filtered ? (
          <p className="text-sm">
            <Link
              className="font-semibold text-primary underline"
              href={`${base}/finance/lines`}
            >
              Ver las líneas de todos los viajes
            </Link>
          </p>
        ) : null}
        <Card>
          {lines.length === 0 ? (
            <EmptyState
              description="Aquí aparecen las líneas que registre en Rentabilidad."
              icon={<Receipt />}
              title="Sin líneas"
            />
          ) : (
            <>
              <DataTable caption="Líneas financieras">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Registrada</TableHeaderCell>
                    <TableHeaderCell>Viaje</TableHeaderCell>
                    <TableHeaderCell>Concepto</TableHeaderCell>
                    <TableHeaderCell align="right">Monto</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lines.map((line) => (
                    <TableRow data-testid="finance-line" key={line.id}>
                      <TableCell>{formatDate(line.createdAt)}</TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {line.reference}
                      </TableCell>
                      <TableCell>
                        <span className="block font-medium">
                          {line.kind === "INGRESO" ? "Ingreso" : "Costo"} ·{" "}
                          {financialCategoryLabel[line.category]}
                        </span>
                        {line.automatic ? (
                          <span className="block text-xs text-muted-foreground">
                            Creada al marcar el viaje como facturado
                          </span>
                        ) : null}
                        {line.notes ? (
                          <span className="block text-xs text-muted-foreground">
                            {line.notes}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell
                        align="right"
                        className={
                          line.voidedAt
                            ? "tabular-nums text-muted-foreground line-through"
                            : "tabular-nums"
                        }
                      >
                        {money(line.amount)}
                      </TableCell>
                      <TableCell>
                        {line.voidedAt ? (
                          <>
                            <StatusBadge label="Anulada" tone="neutral" />
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {line.voidReason} · {line.voidedByName} ·{" "}
                              {formatDate(line.voidedAt)}
                            </span>
                          </>
                        ) : line.lockedByMark ? (
                          <>
                            <StatusBadge label="Facturada" tone="success" />
                            <Link
                              className="mt-1 block text-xs font-semibold text-primary underline"
                              href={`${base}/finance/billing`}
                            >
                              Para cambiarla, anule la marca
                            </Link>
                          </>
                        ) : canManage ? (
                          <VoidLineForm
                            action={voidFinancialEntryAction.bind(
                              null,
                              tenantSlug,
                              line.id,
                            )}
                            label={`línea de ${line.reference}`}
                          />
                        ) : (
                          <StatusBadge label="Vigente" tone="success" />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
              <div className="mt-4">
                <Pagination
                  buildUrl={(page) =>
                    buildPageUrl(`${base}/finance/lines`, pg, page)
                  }
                  hasNext={result.hasNext}
                  hasPrev={result.hasPrev}
                  page={result.page}
                  pageSize={result.pageSize}
                  total={result.total}
                  totalPages={result.totalPages}
                />
              </div>
            </>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
