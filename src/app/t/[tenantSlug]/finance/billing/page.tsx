import { Download, Receipt } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { AnnulMarkForm, MarkBilledForm, RateCardForm } from "@/components/finance/billing-forms";
import { CsvImportPanel } from "@/components/import/csv-import-panel";
import { PeriodDownloadForm } from "@/components/tenant/period-download-form";
import {
  Alert,
  Card,
  CardHeader,
  ConfirmSubmit,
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
  buttonStyles,
  ActionForm,
} from "@/components/ui";
import { parsePagination } from "@/lib/pagination/parse";
import { BILLING_CURRENCY, ITBMS_BASIS_POINTS, formatMinor } from "@/lib/finance/billing";
import { annulBillingMarkAction, markTripBilledAction, saveRateCardAction, setRateCardActiveAction } from "@/lib/server/billing-actions";
import { getBilledTrips, getBillingBoard, getRateCards } from "@/lib/server/billing-data";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { billingNotices } from "@/lib/ui/billing-notices";
import { tenantRoleLabel } from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { formatDateShort } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tarifas y facturación" };

/**
 * Tarifario simple y «Listo para facturar» (Fase 3, ADR-042). Pertenece al módulo `finance`.
 * Lista viajes cerrados con tarifa para que el contador los facture en SU sistema: aquí no se
 * emite ninguna factura ni hay conexión con la DGI. El ITBMS (7 %) se muestra aparte y es referencial.
 */
export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const sp = await searchParams;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.finance.view");
  if (await isModuleNotInPlan(tenant.id, "finance")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Tarifas y facturación" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "finance");
  const canManage = hasPermission(membership.role, "tenant.finance.manage");
  const db = getDb();
  const [board, billed, rates, customers, services] = await Promise.all([
    getBillingBoard(tenant.id, { page: parsePagination(sp).page }),
    getBilledTrips(tenant.id, { page: Number(sp.facturados) || 1 }),
    getRateCards(tenant.id),
    db.customerAccount.findMany({ where: { tenantId: tenant.id, active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.serviceType.findMany({ where: { tenantId: tenant.id, active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const base = `/t/${tenantSlug}`;

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6 [&>*]:min-w-0">
        <PageHeader
          actions={
            board.readyCount > 0 ? (
              <a className={buttonStyles({ size: "md", variant: "outline" })} data-testid="billing-csv" href={`/api/t/${tenantSlug}/export/billing`}>
                <Download aria-hidden className="size-4" />
                Descargar CSV
              </a>
            ) : null
          }
          breadcrumbs={[{ label: tenant.name, href: base }, { label: "Dinero" }, { label: "Tarifas y facturación" }]}
          description="Viajes cerrados con tarifa, listos para que su contador los facture. Aquí no se emite ninguna factura."
          title="Tarifas y facturación"
        />

        <PageNotice code={sp.aviso} messages={billingNotices} />

        <Alert tone="info">
          Se cobra la tarifa del cliente (o la línea «Tarifa base» del viaje) más los recargos facturables registrados en Rentabilidad. Los montos son en {BILLING_CURRENCY}. El ITBMS ({ITBMS_BASIS_POINTS / 100} %) se muestra aparte y es solo referencial: confirme con su contador si aplica a cada servicio.
        </Alert>

        <Card>
          <CardHeader
            description={`${board.readyCount} viaje(s) · ${formatMinor(board.readyTotalMinor)} ${BILLING_CURRENCY} sin ITBMS${board.billedCount ? ` · ${board.billedCount} ya facturado(s)` : ""}`}
            icon={<Receipt />}
            title="Listos para facturar"
          />
          {board.ready.length === 0 ? (
            <EmptyState description="Aparecen cuando un viaje se cierra y su cliente tiene tarifa para ese servicio." title="Nada pendiente de facturar" />
          ) : (
            <div className="mt-3">
            <DataTable caption="Viajes listos para facturar">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Viaje</TableHeaderCell>
                  <TableHeaderCell>Cliente · servicio</TableHeaderCell>
                  <TableHeaderCell>Cierre</TableHeaderCell>
                  <TableHeaderCell align="right">Monto</TableHeaderCell>
                  <TableHeaderCell align="right">ITBMS ref.</TableHeaderCell>
                  {canManage ? <TableHeaderCell>Acción</TableHeaderCell> : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {board.ready.map((trip) => (
                  <TableRow data-testid={`billing-ready-${trip.reference}`} key={trip.id}>
                    <TableCell className="font-mono text-xs font-semibold">{trip.reference}</TableCell>
                    <TableCell>
                      <span className="block font-medium">{trip.customerName}</span>
                      <span className="block text-xs text-muted-foreground">{trip.serviceName}</span>
                    </TableCell>
                    <TableCell>{formatDateShort(trip.closedAt)}</TableCell>
                    <TableCell align="right" className="tabular-nums">
                      {formatMinor(trip.amountMinor)}
                      {trip.extrasMinor > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          Base {formatMinor(trip.baseMinor)} + recargos {formatMinor(trip.extrasMinor)}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell align="right" className="tabular-nums text-muted-foreground">{formatMinor(trip.itbmsMinor)}</TableCell>
                    {canManage ? (
                      <TableCell>
                        <MarkBilledForm action={markTripBilledAction.bind(null, tenantSlug, trip.id)} reference={trip.reference} />
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
            </div>
          )}
          <div className="mt-4">
            <Pagination
              buildUrl={(page) => `${base}/finance/billing?page=${page}`}
              hasNext={board.page < board.pageCount}
              hasPrev={board.page > 1}
              page={board.page}
              pageSize={board.pageSize}
              total={board.readyCount}
              totalPages={board.pageCount}
            />
          </div>
        </Card>

        {board.missingRate.length > 0 ? (
          <Card>
            <CardHeader description="Defina la tarifa de su cliente para el servicio y pasarán a «Listos para facturar»." title="Cerrados sin tarifa" />
            <ul className="mt-3 grid gap-1.5 text-sm" data-testid="billing-missing">
              {board.missingRate.map((trip) => (
                <li className="flex flex-wrap items-center gap-2" key={trip.id}>
                  <span className="font-mono text-xs font-semibold">{trip.reference}</span>
                  <span className="text-muted-foreground">{trip.customerName} · {trip.serviceName}</span>
                  <StatusBadge label="Sin tarifa" tone="warning" />
                  {trip.extrasMinor > 0 ? <span className="text-xs text-muted-foreground">Recargos registrados: {formatMinor(trip.extrasMinor)} {BILLING_CURRENCY}</span> : null}
                </li>
              ))}
            </ul>
            {board.missingCount > board.missingRate.length ? (
              <p className="mt-2 text-xs text-muted-foreground">Y {board.missingCount - board.missingRate.length} más sin tarifa.</p>
            ) : null}
          </Card>
        ) : null}

        {billed.total > 0 ? (
          <Card data-testid="billing-billed">
            <CardHeader description="Lo marcado como facturado, con el monto que quedó congelado. Si se marcó por error, anule la marca." title="Facturados" />
            <div className="mt-3">
              <DataTable caption="Viajes facturados">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Viaje</TableHeaderCell>
                    <TableHeaderCell>Cliente</TableHeaderCell>
                    <TableHeaderCell>Marcado</TableHeaderCell>
                    <TableHeaderCell>N.º de factura</TableHeaderCell>
                    <TableHeaderCell align="right">Monto</TableHeaderCell>
                    {canManage ? <TableHeaderCell>Acción</TableHeaderCell> : null}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {billed.rows.map((row) => (
                    <TableRow data-testid={`billed-${row.reference}`} key={row.tripId}>
                      <TableCell className="font-mono text-xs font-semibold">{row.reference}</TableCell>
                      <TableCell>{row.customerName}</TableCell>
                      <TableCell>{formatDateShort(row.markedAt)}</TableCell>
                      <TableCell>{row.invoiceRef ?? "—"}</TableCell>
                      <TableCell align="right" className="tabular-nums">{formatMinor(row.amountMinor)} {row.currency}</TableCell>
                      {canManage ? (
                        <TableCell>
                          <AnnulMarkForm action={annulBillingMarkAction.bind(null, tenantSlug, row.tripId)} reference={row.reference} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            </div>
            <div className="mt-4">
              <Pagination
                buildUrl={(page) => `${base}/finance/billing?facturados=${page}`}
                hasNext={billed.page < billed.pageCount}
                hasPrev={billed.page > 1}
                page={billed.page}
                pageSize={billed.pageSize}
                total={billed.total}
                totalPages={billed.pageCount}
              />
            </div>
            <div className="mt-4">
              <PeriodDownloadForm action={`/api/t/${tenantSlug}/export/billed`} label="Descargar facturado" help="Descarga lo facturado; el periodo mira la fecha en que se marcó (días de Panamá)." />
            </div>
          </Card>
        ) : null}

        <Card>
          <CardHeader description="Una tarifa por cliente y tipo de servicio. Guardar de nuevo la misma pareja cambia el monto." title="Tarifario" />
          {canManage ? (
            <div className="mt-3">
              <RateCardForm
                action={saveRateCardAction.bind(null, tenantSlug)}
                customers={customers.map((c) => ({ value: c.id, label: c.name }))}
                services={services.map((s) => ({ value: s.id, label: s.name }))}
              />
              <div className="mt-4">
                <CsvImportPanel canImport kind="rates" tenantSlug={tenantSlug} />
              </div>
            </div>
          ) : null}
          {rates.length === 0 ? (
            <EmptyState description="Cree la primera tarifa con el formulario de arriba." title="Aún no hay tarifas" />
          ) : (
            <div className="mt-3">
            <DataTable caption="Tarifario por cliente y servicio">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Cliente</TableHeaderCell>
                  <TableHeaderCell>Servicio</TableHeaderCell>
                  <TableHeaderCell align="right">Tarifa</TableHeaderCell>
                  <TableHeaderCell>Estado</TableHeaderCell>
                  {canManage ? <TableHeaderCell>Acción</TableHeaderCell> : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {rates.map((rate) => (
                  <TableRow data-testid={`rate-row-${rate.id}`} key={rate.id}>
                    <TableCell>{rate.customerAccount.name}</TableCell>
                    <TableCell>{rate.serviceType.name}</TableCell>
                    <TableCell align="right" className="tabular-nums">{formatMinor(rate.amountMinor)} {rate.currency}</TableCell>
                    <TableCell><StatusBadge label={rate.active ? "Activa" : "Inactiva"} tone={rate.active ? "success" : "neutral"} /></TableCell>
                    {canManage ? (
                      <TableCell>
                        <ActionForm action={setRateCardActiveAction.bind(null, tenantSlug, rate.id, !rate.active)}>
                          <ConfirmSubmit
                            confirmLabel={rate.active ? "Sí, desactivar" : "Sí, activar"}
                            label={rate.active ? "Desactivar" : "Activar"}
                            message={rate.active ? "Los viajes de este cliente y servicio quedarán «sin tarifa» hasta reactivarla." : "La tarifa volverá a aplicarse a los viajes cerrados."}
                            size="sm"
                            variant="outline"
                          />
                        </ActionForm>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
