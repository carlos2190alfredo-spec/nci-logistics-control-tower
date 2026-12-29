import Link from "next/link";
import { DollarSign, TrendingUp, TrendingDown, Plus } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Alert,
  Card,
  CardHeader,
  Collapsible,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  SegmentedLinks,
  SelectField,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
  ServerForm,
} from "@/components/ui";
import { ExportCsvButton } from "@/components/tenant/export-csv-button";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { getDb } from "@/lib/server/db";
import { getTenantProfitability, MAX_PROFITABILITY_LINES } from "@/lib/server/finance-data";
import { PERIOD_LABELS, periodInputFrom, periodSearchParams, resolvePeriod, type PeriodKey } from "@/lib/finance/period";
import { addFinancialEntryAction } from "@/lib/server/finance-actions";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";
import { financialCategoryLabel, COST_CATEGORIES, REVENUE_CATEGORIES } from "@/lib/ui/finance";

export const metadata = { title: "Finanzas" };

export const dynamic = "force-dynamic";

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const PRESET_PERIODS: readonly PeriodKey[] = ["todo", "mes", "mes_anterior", "30d", "90d", "anio"];

export default async function FinancePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.finance.view");
  if (await isModuleNotInPlan(tenant.id, "finance")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Rentabilidad" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "finance");

  // El periodo viene de la URL pero solo acota fechas: el tenant sale de la ruta y la sesión, nunca del navegador.
  const period = resolvePeriod(periodInputFrom(await searchParams));
  const periodQuery = new URLSearchParams(periodSearchParams(period)).toString();
  const withPeriod = (path: string) => (periodQuery ? `${path}?${periodQuery}` : path);
  const { total, toBill, trips, byClient, byRoute, byDriver, byVehicle, byEquipment, truncated } = await getTenantProfitability(tenant.id, period);
  const canManage = hasPermission(membership.role, "tenant.finance.manage");
  const recentTrips = await getDb().trip.findMany({
    where: { tenantId: tenant.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, reference: true },
  });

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
            { label: "Rentabilidad" },
          ]}
          description="Ingresos, costos y margen por servicio. Los ingresos son lo que se cobra al cliente, sin ITBMS; un viaje cerrado sin facturar ya cuenta con su tarifa."
          title="Rentabilidad"
        />

        <section aria-label="Periodo" className="grid gap-3" data-testid="profit-period">
          <SegmentedLinks
            items={PRESET_PERIODS.map((key) => ({
              label: PERIOD_LABELS[key],
              href: key === "todo" ? `/t/${tenantSlug}/finance` : `/t/${tenantSlug}/finance?periodo=${key}`,
              active: period.key === key,
            }))}
            label="Periodo de la rentabilidad"
          />
          <form action={`/t/${tenantSlug}/finance`} className="flex flex-wrap items-end gap-3" method="get">
            <input name="periodo" type="hidden" value="personalizado" />
            <Field defaultValue={period.fromDay ?? ""} label="Desde" name="desde" required type="date" />
            <Field defaultValue={period.toDay ?? ""} label="Hasta" name="hasta" required type="date" />
            <SubmitButton variant="secondary">Aplicar rango</SubmitButton>
          </form>
          <p className="text-sm text-muted-foreground" data-testid="profit-period-label">
            Mostrando: <strong className="text-foreground">{period.label}</strong>. Los viajes se cuentan por su fecha programada y el
            mantenimiento por la fecha en que se completó.
          </p>
          {period.error ? <Alert tone="warning">{period.error}</Alert> : null}
          {truncated ? (
            <div data-testid="profit-truncated">
              <Alert tone="warning">
                Este periodo tiene más de {MAX_PROFITABILITY_LINES.toLocaleString("es-PA")} líneas financieras: las cifras de abajo son parciales y no deben usarse para decidir. Acote el periodo (por ejemplo, un mes) para ver cifras completas.
              </Alert>
            </div>
          ) : null}
        </section>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader icon={<TrendingUp />} title="Ingresos" />
            <p className="mt-2 text-3xl font-bold text-foreground">{money(total.revenue)}</p>
            {toBill > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="profit-to-bill">Incluye {money(toBill)} por facturar.</p>
            ) : null}
          </Card>
          <Card>
            <CardHeader icon={<TrendingDown />} title="Costos" />
            <p className="mt-2 text-3xl font-bold text-foreground">{money(total.cost)}</p>
          </Card>
          <Card>
            <CardHeader icon={<DollarSign />} title="Margen" />
            <p className={`mt-2 text-3xl font-bold ${total.margin >= 0 ? "text-success" : "text-danger"}`}>{money(total.margin)}</p>
          </Card>
          <Card>
            <CardHeader icon={<DollarSign />} title="Margen %" />
            <p className={`mt-2 text-3xl font-bold ${total.marginPct >= 0 ? "text-success" : "text-danger"}`}>{total.marginPct}%</p>
          </Card>
        </div>

        {canManage ? (
          <Collapsible icon={<Plus />} summary="Registrar línea financiera" tone="default">
            <ServerForm action={addFinancialEntryAction.bind(null, tenantSlug)} className="grid gap-3 sm:grid-cols-2">
              <SelectField label="Viaje" name="tripId">
                {recentTrips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.reference}
                  </option>
                ))}
              </SelectField>
              <Field help="Solo si el viaje no está en la lista, que muestra los 100 más recientes." label="Otro (por referencia)" maxLength={40} name="tripReference" required={false} />
              <SelectField label="Categoría" name="category">
                <optgroup label="Ingresos">
                  {REVENUE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{financialCategoryLabel[c]}</option>
                  ))}
                </optgroup>
                <optgroup label="Costos">
                  {COST_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{financialCategoryLabel[c]}</option>
                  ))}
                </optgroup>
              </SelectField>
              <Field inputMode="decimal" label="Monto (USD)" min="0" name="amount" placeholder="0.00" required step="0.01" type="number" />
              <label className="flex items-center gap-2 self-end text-sm text-foreground">
                <input className="size-4 rounded border-border accent-primary" defaultChecked name="billable" type="checkbox" />
                Facturable al cliente
              </label>
              <div className="sm:col-span-2">
                <TextArea label="Observaciones" name="notes" />
              </div>
              <div className="sm:col-span-2">
                <SubmitButton>Registrar línea</SubmitButton>
              </div>
            </ServerForm>
          </Collapsible>
        ) : null}

        <Card>
          <CardHeader description="Rentabilidad por servicio." icon={<DollarSign />} title="Por viaje" />
          <div className="mt-4 overflow-x-auto">
            {trips.length ? (
              <DataTable caption="Rentabilidad por viaje">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Viaje</TableHeaderCell>
                    <TableHeaderCell>Cliente</TableHeaderCell>
                    <TableHeaderCell>Ingresos</TableHeaderCell>
                    <TableHeaderCell>Costos</TableHeaderCell>
                    <TableHeaderCell>Margen</TableHeaderCell>
                    <TableHeaderCell>Margen %</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {trips.map((t) => (
                    <TableRow data-testid={`profit-trip-${t.reference}`} key={t.tripId}>
                      <TableCell className="font-mono font-semibold text-foreground">
                        <Link className="underline" href={`/t/${tenantSlug}/finance/lines?viaje=${t.tripId}`} title="Ver las líneas de este viaje">
                          {t.reference}
                        </Link>
                      </TableCell>
                      <TableCell>{t.customerName}</TableCell>
                      <TableCell numeric>
                        {money(t.summary.revenue)}
                        {t.toBill > 0 ? (
                          <span className="mt-1 block">
                            <StatusBadge label="Por facturar" tone="warning" />
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell numeric>{money(t.summary.cost)}</TableCell>
                      <TableCell numeric>
                        <StatusBadge label={money(t.summary.margin)} tone={t.summary.margin >= 0 ? "success" : "danger"} />
                      </TableCell>
                      <TableCell numeric>{t.summary.marginPct}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState
                description={
                  period.key === "todo"
                    ? "Registre ingresos y costos por viaje para ver la rentabilidad."
                    : "Ningún viaje programado en este periodo tiene líneas financieras ni tarifa por facturar. Pruebe con otro periodo."
                }
                icon={<DollarSign />}
                title="Sin datos financieros"
              />
            )}
          </div>
        </Card>

        <div className="grid gap-6 2xl:grid-cols-2 [&>*]:min-w-0">
          {[
            { title: "Por cliente", rows: byClient, head: "Cliente" },
            { title: "Por ruta", rows: byRoute, head: "Ruta" },
            { title: "Por conductor", rows: byDriver, head: "Conductor" },
          ].map((group) => (
            <Card key={group.title}>
              <CardHeader description="Margen agregado." icon={<DollarSign />} title={group.title} />
              <div className="mt-4 overflow-x-auto">
                {group.rows.length ? (
                  <DataTable caption={group.title}>
                    <TableHead>
                      <tr>
                        <TableHeaderCell>{group.head}</TableHeaderCell>
                        <TableHeaderCell>Servicios</TableHeaderCell>
                        <TableHeaderCell>Margen</TableHeaderCell>
                        <TableHeaderCell>Margen %</TableHeaderCell>
                      </tr>
                    </TableHead>
                    <TableBody>
                      {group.rows.map((g) => (
                        <TableRow key={g.key}>
                          <TableCell>{g.label}</TableCell>
                          <TableCell numeric>{g.count}</TableCell>
                          <TableCell numeric>
                            <StatusBadge label={money(g.summary.margin)} tone={g.summary.margin >= 0 ? "success" : "danger"} />
                          </TableCell>
                          <TableCell numeric>{g.summary.marginPct}%</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                ) : (
                  <EmptyState compact icon={<DollarSign />} title="Sin datos" />
                )}
              </div>
            </Card>
          ))}
          {[
            { title: "Por equipo", rows: byVehicle, head: "Vehículo", testId: "profit-vehicle" },
            { title: "Por remolque o chasis", rows: byEquipment, head: "Equipo", testId: "profit-equipment" },
          ].map((group) => (
            <Card className="2xl:col-span-2" key={group.title}>
              <CardHeader description="Margen de los viajes menos el mantenimiento completado. Los totales de arriba y las demás tablas no lo descuentan." icon={<DollarSign />} title={group.title} />
              <div className="mt-4 overflow-x-auto" data-testid={group.testId}>
                {group.rows.length ? (
                  <DataTable caption={group.title}>
                    <TableHead>
                      <tr>
                        <TableHeaderCell>{group.head}</TableHeaderCell>
                        <TableHeaderCell>Servicios</TableHeaderCell>
                        <TableHeaderCell>Margen viajes</TableHeaderCell>
                        <TableHeaderCell>Mantenimiento</TableHeaderCell>
                        <TableHeaderCell>Margen neto</TableHeaderCell>
                        <TableHeaderCell>Neto %</TableHeaderCell>
                      </tr>
                    </TableHead>
                    <TableBody>
                      {group.rows.map((g) => (
                        <TableRow data-testid="profit-asset-row" key={g.key}>
                          <TableCell>
                            {g.label}
                            {g.unmatched ? (
                              <span className="ml-2 inline-block align-middle" data-testid="profit-unmatched">
                                <StatusBadge label="Código sin activo en la flota" tone="warning" />
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell numeric>{g.count}</TableCell>
                          <TableCell numeric>{money(g.summary.margin)}</TableCell>
                          <TableCell numeric>{g.maintenanceCost ? money(g.maintenanceCost) : "—"}</TableCell>
                          <TableCell numeric>
                            <StatusBadge label={money(g.netMargin)} tone={g.netMargin >= 0 ? "success" : "danger"} />
                          </TableCell>
                          <TableCell numeric>{g.netMarginPct}%</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </DataTable>
                ) : (
                  <EmptyState compact icon={<DollarSign />} title="Sin datos" />
                )}
              </div>
            </Card>
          ))}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Link
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
            href={`/t/${tenantSlug}/finance/lines`}
          >
            Ver y anular líneas
          </Link>
          <a
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
            download
            href={withPeriod(`/api/t/${tenantSlug}/finance/report.pdf`)}
          >
            <DollarSign aria-hidden className="size-4" />
            Reporte PDF
          </a>
          <ExportCsvButton href={withPeriod(`/api/t/${tenantSlug}/export/finance`)} label="Exportar finanzas" />
        </div>
      </div>
    </AppShell>
  );
}
