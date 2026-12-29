import { Wrench, Ban, ClipboardList, Plus, CalendarClock, Gauge, Pencil } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  Collapsible,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  PageNotice,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
  ActionForm,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { parsePagination } from "@/lib/pagination/parse";
import { getFleetAssetCodes, getMaintenanceOrders, getOrphanOrders, getServicesDue, getVehicleOdometers, summarizeMaintenance } from "@/lib/server/maintenance-data";
import {
  correctMaintenanceCostAction,
  createMaintenanceOrderAction,
  fixMaintenanceOrderCodeAction,
  recordOdometerAction,
  transitionMaintenanceOrderAction,
  updateMaintenanceOrderAction,
} from "@/lib/server/maintenance-actions";
import { getDb } from "@/lib/server/db";
import { isUuid } from "@/lib/ids";
import { eventDay } from "@/lib/datetime";
import Link from "next/link";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";
import {
  maintenanceAssetLabel,
  maintenanceStatusLabel,
  maintenanceStatusTone,
  maintenanceTypeLabel,
} from "@/lib/ui/maintenance";
import { serviceDueSummary } from "@/lib/fleet/service-due";
import { formatMinor } from "@/lib/finance/billing";
import { SearchForm } from "@/components/tenant/search-form";
import { formatCalendarDate, formatDateShort, formatDay } from "@/lib/utils";

export const metadata = { title: "Mantenimiento" };

const NOTICES = {
  "costo-invalido": { tone: "warning", message: "La orden no se completó: escriba el costo con hasta 2 decimales, p. ej. 149.90, o déjelo vacío." },
} as const;

export const dynamic = "force-dynamic";

/** Las órdenes se registran en USD. */
const usd = (amount: { toString(): string }) => `${formatMinor(Math.round(Number(amount.toString()) * 100))} USD`;

export default async function MaintenancePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { aviso, editar, costo, q } = await searchParams;
  const search = parsePagination({ q }).search;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.view");
  await requireModuleEnabled(tenant.id, "maintenance");

  const [orders, servicesDue, fleetCodes, orphans, odometers] = await Promise.all([
    getMaintenanceOrders(tenant.id),
    getServicesDue(tenant.id),
    getFleetAssetCodes(tenant.id),
    getOrphanOrders(tenant.id),
    getVehicleOdometers(tenant.id),
  ]);
  // Las cifras son de toda la empresa; la búsqueda solo acota la tabla.
  const rows = search ? await getMaintenanceOrders(tenant.id, search) : orders;
  const counts = summarizeMaintenance(orders);
  const canManage = hasPermission(membership.role, "tenant.maintenance.manage");
  // La orden que se edita se busca siempre dentro de la empresa, y solo si sigue abierta.
  const editing =
    canManage && typeof editar === "string" && isUuid(editar)
      ? await getDb().maintenanceOrder.findFirst({
          where: { id: editar, tenantId: tenant.id, status: { in: ["PROGRAMADO", "EN_PROGRESO"] } },
        })
      : null;
  const costing =
    canManage && typeof costo === "string" && isUuid(costo)
      ? await getDb().maintenanceOrder.findFirst({
          where: { id: costo, tenantId: tenant.id, status: { not: "CANCELADO" } },
        })
      : null;
  const orderLink = (param: "editar" | "costo", id: string) =>
    `/t/${tenantSlug}/maintenance?${search ? `q=${encodeURIComponent(search)}&` : ""}${param}=${id}`;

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
            { label: "Mantenimiento" },
          ]}
          description="Órdenes de mantenimiento preventivo y correctivo. Un equipo con orden abierta que bloquea no puede asignarse."
          title="Mantenimiento de flota"
        />
        <PageNotice code={aviso} messages={NOTICES} />

        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader icon={<ClipboardList />} title="Órdenes" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.total}</p>
          </Card>
          <Card>
            <CardHeader icon={<Wrench />} title="Abiertas" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.open}</p>
          </Card>
          <Card>
            <CardHeader icon={<Ban />} title="Equipos bloqueados" />
            <p className="mt-2 text-3xl font-bold text-foreground">{counts.blockedAssets}</p>
          </Card>
        </div>

        <Card data-testid="services-due">
          <CardHeader
            description="Próximo servicio de cada activo según su última orden completada. Se avisa 30 días antes de la fecha y, en vehículos con odómetro registrado, 1 000 km antes del kilometraje."
            icon={<CalendarClock />}
            title="Servicios por vencer"
          />
          {servicesDue.length ? (
            <ul className="mt-4 grid gap-2">
              {servicesDue.map((due) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3 text-sm"
                  data-testid="service-due-row"
                  key={`${due.assetType}:${due.assetCode}`}
                >
                  <span className="min-w-0">
                    <span className="font-medium text-foreground">{maintenanceAssetLabel[due.assetType]} {due.assetCode}</span>
                    <span className="block text-xs text-muted-foreground">
                      {due.dueAt ? `Fecha prevista: ${formatCalendarDate(due.dueAt)}` : "Sin fecha prevista"}
                      {due.dueKm !== null ? ` · Próximo servicio a los ${due.dueKm.toLocaleString("es-PA")} km` : ""}
                      {due.currentKm !== null
                        ? ` · Odómetro: ${due.currentKm.toLocaleString("es-PA")} km${due.odometerAt ? ` (${formatDateShort(due.odometerAt)})` : ""}`
                        : due.lastKm !== null
                          ? ` (último km anotado: ${due.lastKm.toLocaleString("es-PA")})`
                          : ""}
                    </span>
                  </span>
                  <StatusBadge label={serviceDueSummary(due)} tone={due.state === "overdue" ? "danger" : "warning"} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              Ningún servicio vence en los próximos 30 días. Al completar una orden con «Próximo servicio (fecha)», el activo aparece aquí cuando se acerque.
            </p>
          )}
        </Card>

        <Card data-testid="odometers">
          <CardHeader
            description="Última lectura del odómetro de cada vehículo. Con ella, «Servicios por vencer» avisa cuando faltan 1 000 km o menos para el próximo servicio. Al completar una orden con odómetro, la lectura se actualiza sola. Escriba el código o la placa del vehículo."
            icon={<Gauge />}
            title="Odómetro de vehículos"
          />
          {canManage ? (
            <ServerForm action={recordOdometerAction.bind(null, tenantSlug)} className="mt-4 flex flex-wrap items-end gap-2" testId="odometer-form">
              <Field label="Vehículo" list="maintenance-vehicle-codes" name="assetCode" placeholder="VH-1" required />
              <datalist id="maintenance-vehicle-codes">
                {fleetCodes.vehicles.map((code) => (
                  <option key={code} value={code} />
                ))}
              </datalist>
              <Field label="Odómetro (km)" name="km" required type="number" />
              <label className="flex items-center gap-2 pb-2 text-sm text-foreground">
                <input className="size-4 rounded border-border accent-primary" name="correction" type="checkbox" />
                Es una corrección (el valor es menor)
              </label>
              <SubmitButton>Registrar odómetro</SubmitButton>
            </ServerForm>
          ) : null}
          {odometers.rows.some((v) => v.odometerKm !== null) ? (
            <ul className="mt-4 grid gap-2">
              {odometers.rows
                .filter((v) => v.odometerKm !== null)
                .map((v) => (
                  <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3 text-sm" data-testid="odometer-row" key={v.code}>
                    <span className="font-medium text-foreground">{v.code} <span className="font-normal text-muted-foreground">· {v.plate}</span></span>
                    <span className="text-muted-foreground">
                      {v.odometerKm!.toLocaleString("es-PA")} km{v.odometerAt ? ` · ${formatDateShort(v.odometerAt)}` : ""}
                    </span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">Aún no hay lecturas. Registre el odómetro de un vehículo para activar el aviso por kilometraje.</p>
          )}
          {odometers.total > odometers.rows.length ? (
            <p className="mt-2 text-xs text-muted-foreground">Se muestran {odometers.rows.length} de {odometers.total} vehículos con lectura.</p>
          ) : null}
        </Card>

        {orphans.total > 0 ? (
          <Card data-testid="orphan-orders">
            <CardHeader
              description="Estas órdenes apuntan a un código que no existe en su flota (o a una placa). Mientras no se corrijan, no bloquean la asignación ni cuentan en la rentabilidad del activo."
              icon={<Ban />}
              title={`Órdenes con activo desconocido (${orphans.total})`}
            />
            <ul className="mt-4 grid gap-2">
              {orphans.rows.map((order) => (
                <li className="grid gap-2 rounded-lg border border-border bg-surface p-3 text-sm" data-testid="orphan-order-row" key={order.id}>
                  <span className="min-w-0">
                    <span className="font-medium text-foreground">{maintenanceAssetLabel[order.assetType]} «{order.assetCode}»</span>
                    <span className="block text-xs text-muted-foreground">{maintenanceStatusLabel[order.status as keyof typeof maintenanceStatusLabel] ?? order.status} · {order.description}</span>
                  </span>
                  {canManage ? (
                    <ServerForm action={fixMaintenanceOrderCodeAction.bind(null, tenantSlug)} className="flex flex-wrap items-end gap-2" resetOnSuccess={false}>
                      <input name="orderId" type="hidden" value={order.id} />
                      <Field label="Código correcto" list="maintenance-fleet-codes" name="assetCode" placeholder="VH-1" />
                      <SubmitButton>Corregir código</SubmitButton>
                    </ServerForm>
                  ) : null}
                </li>
              ))}
            </ul>
            {orphans.total > orphans.rows.length ? (
              <p className="mt-3 text-xs text-muted-foreground">Se muestran las {orphans.rows.length} más recientes; al corregirlas aparecen las siguientes.</p>
            ) : null}
          </Card>
        ) : null}

        {canManage ? (
          <Collapsible icon={<Plus />} summary="Registrar orden de mantenimiento" tone="default">
            <ServerForm action={createMaintenanceOrderAction.bind(null, tenantSlug)} className="grid gap-3 sm:grid-cols-2" testId="maintenance-form">
              <SelectField label="Tipo de activo" name="assetType">
                <option value="VEHICULO">Vehículo</option>
                <option value="EQUIPO">Equipo</option>
              </SelectField>
              <Field
                help="Código de un vehículo o equipo de su flota (VH-1, EQ-1…). Para vehículos también sirve la placa."
                label="Activo"
                list="maintenance-fleet-codes"
                name="assetCode"
                placeholder="VH-1"
                required
              />
              <datalist id="maintenance-fleet-codes">
                {[...fleetCodes.vehicles, ...fleetCodes.equipment].map((code) => (
                  <option key={code} value={code} />
                ))}
              </datalist>
              <SelectField label="Tipo" name="type">
                <option value="PREVENTIVO">Preventivo</option>
                <option value="CORRECTIVO">Correctivo</option>
                <option value="INSPECCION">Inspección</option>
              </SelectField>
              <Field label="Proveedor" name="provider" required={false} />
              <Field label="Fecha programada" name="scheduledAt" required={false} type="date" />
              <Field inputMode="decimal" label="Costo" min="0" name="cost" required={false} step="0.01" type="number" />
              <Field label="Odómetro (km)" name="odometerKm" required={false} type="number" />
              <Field label="Próximo servicio (km)" name="nextServiceKm" required={false} type="number" />
              <Field label="Próximo servicio (fecha)" name="nextServiceAt" required={false} type="date" />
              <label className="flex items-center gap-2 self-end text-sm text-foreground">
                <input name="blocksAssetSent" type="hidden" value="1" />
                <input className="size-4 rounded border-border accent-primary" defaultChecked name="blocksAsset" type="checkbox" />
                Bloquea el equipo para asignación
              </label>
              <div className="sm:col-span-2">
                <TextArea label="Descripción" name="description" />
              </div>
              <div className="sm:col-span-2">
                <SubmitButton>Registrar orden</SubmitButton>
              </div>
            </ServerForm>
          </Collapsible>
        ) : null}

        {editing ? (
          <Card>
            <CardHeader icon={<Pencil />} title={`Editar orden de ${maintenanceAssetLabel[editing.assetType]} ${editing.assetCode}`} />
            <ServerForm
              action={updateMaintenanceOrderAction.bind(null, tenantSlug)}
              className="mt-4 grid gap-3 sm:grid-cols-2"
              key={editing.id}
              resetOnSuccess={false}
              testId="maintenance-edit"
            >
              <input name="orderId" type="hidden" value={editing.id} />
              <Field defaultValue={editing.provider ?? ""} label="Proveedor" maxLength={120} name="provider" required={false} />
              <Field
                defaultValue={editing.scheduledAt ? eventDay(editing.scheduledAt) : ""}
                label="Fecha programada"
                name="scheduledAt"
                required={false}
                type="date"
              />
              <div className="sm:col-span-2">
                <TextArea defaultValue={editing.description} label="Descripción" maxLength={500} name="description" required />
              </div>
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <SubmitButton>Guardar cambios</SubmitButton>
                <Link className="text-sm font-semibold text-primary hover:underline" href={`/t/${tenantSlug}/maintenance`}>
                  Cerrar
                </Link>
              </div>
            </ServerForm>
          </Card>
        ) : null}

        {costing ? (
          <Card>
            <CardHeader
              description={
                costing.cost === null
                  ? "La orden no tiene costo anotado. Escriba el costo y de dónde sale (factura, cotización…)."
                  : `Costo anotado: ${usd(costing.cost)}. El cambio queda registrado con su motivo.`
              }
              icon={<Pencil />}
              title={`Costo de la orden de ${maintenanceAssetLabel[costing.assetType]} ${costing.assetCode}`}
            />
            <ServerForm
              action={correctMaintenanceCostAction.bind(null, tenantSlug)}
              className="mt-4 grid gap-3 sm:grid-cols-2"
              key={costing.id}
              resetOnSuccess={false}
              testId="maintenance-cost"
            >
              <input name="orderId" type="hidden" value={costing.id} />
              <Field defaultValue={costing.cost?.toFixed(2) ?? ""} inputMode="decimal" label="Costo (USD)" name="cost" required />
              <Field label="Motivo" maxLength={200} name="reason" placeholder="Factura del taller" required />
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <SubmitButton>Guardar costo</SubmitButton>
                <Link className="text-sm font-semibold text-primary hover:underline" href={`/t/${tenantSlug}/maintenance`}>
                  Cerrar
                </Link>
              </div>
            </ServerForm>
          </Card>
        ) : null}

        <Card>
          <CardHeader description="Órdenes registradas, con su proveedor, costo, cierre y próximo servicio." icon={<Wrench />} title="Órdenes" />
          <div className="mt-4">
            <SearchForm
              action={`/t/${tenantSlug}/maintenance`}
              label="Buscar órdenes de mantenimiento"
              placeholder="Activo, descripción o proveedor"
              query={search}
            />
          </div>
          <div className="mt-4 overflow-x-auto">
            {rows.length ? (
              <DataTable caption="Órdenes de mantenimiento">
                <TableHead>
                  <tr>
                    {/* Datos afines en una misma columna: con una por dato, las acciones quedaban fuera de la vista. */}
                    <TableHeaderCell>Activo</TableHeaderCell>
                    <TableHeaderCell>Descripción</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                    <TableHeaderCell>Fechas</TableHeaderCell>
                    <TableHeaderCell>Costo</TableHeaderCell>
                    <TableHeaderCell>Próximo servicio</TableHeaderCell>
                    {canManage ? <TableHeaderCell><span className="sr-only">Acciones</span></TableHeaderCell> : null}
                  </tr>
                </TableHead>
                <TableBody>
                  {rows.map((o) => {
                    const isOpen = o.status === "PROGRAMADO" || o.status === "EN_PROGRESO";
                    return (
                      <TableRow key={o.id}>
                        <TableCell>
                          <span className="block font-medium text-foreground">{maintenanceAssetLabel[o.assetType]} {o.assetCode}</span>
                          <span className="block text-xs text-muted-foreground">{maintenanceTypeLabel[o.type]}</span>
                        </TableCell>
                        <TableCell>
                          <span className="line-clamp-2">{o.description}</span>
                          {o.provider ? <span className="block text-xs text-muted-foreground">Proveedor: {o.provider}</span> : null}
                        </TableCell>
                        <TableCell>
                          <StatusBadge label={maintenanceStatusLabel[o.status]} tone={maintenanceStatusTone[o.status]} />
                          {isOpen && o.blocksAsset ? <span className="mt-1 block text-xs text-muted-foreground">Bloquea el activo</span> : null}
                        </TableCell>
                        <TableCell numeric>
                          <span className="block">{o.scheduledAt ? `Programada: ${formatCalendarDate(o.scheduledAt)}` : "Sin programar"}</span>
                          {o.completedAt ? <span className="block">Cierre: {formatDay(o.completedAt)}</span> : null}
                        </TableCell>
                        <TableCell numeric>
                          <span className="block whitespace-nowrap">{o.cost === null ? "—" : usd(o.cost)}</span>
                          {canManage && o.status !== "CANCELADO" ? (
                            <Link
                              aria-label={`${o.cost === null ? "Añadir" : "Corregir"} el costo de la orden de ${o.assetCode}`}
                              className="text-xs font-semibold text-primary hover:underline"
                              href={orderLink("costo", o.id)}
                            >
                              {o.cost === null ? "Añadir" : "Corregir"}
                            </Link>
                          ) : null}
                        </TableCell>
                        <TableCell numeric>
                          {o.nextServiceAt || o.nextServiceKm !== null ? (
                            <>
                              {o.nextServiceAt ? <span className="block whitespace-nowrap">{formatCalendarDate(o.nextServiceAt)}</span> : null}
                              {o.nextServiceKm !== null ? <span className="block whitespace-nowrap">{o.nextServiceKm.toLocaleString("es-PA")} km</span> : null}
                            </>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        {canManage ? (
                          <TableCell>
                            {isOpen ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  aria-label={`Editar la orden de ${o.assetCode}`}
                                  className="px-1 text-xs font-semibold text-primary hover:underline"
                                  href={orderLink("editar", o.id)}
                                >
                                  Editar
                                </Link>
                                {o.status === "PROGRAMADO" ? (
                                  <ActionForm action={transitionMaintenanceOrderAction.bind(null, tenantSlug)}>
                                    <input name="orderId" type="hidden" value={o.id} />
                                    <input name="action" type="hidden" value="start" />
                                    <SubmitButton className="min-h-0 rounded-md px-2 py-1 font-medium" size="sm" variant="outline">Iniciar</SubmitButton>
                                  </ActionForm>
                                ) : null}
                                <ActionForm action={transitionMaintenanceOrderAction.bind(null, tenantSlug)}>
                                  <input name="orderId" type="hidden" value={o.id} />
                                  <input name="action" type="hidden" value="complete" />
                                  <input aria-label={`Costo final de ${o.assetCode} en USD (opcional)`} className="min-h-10 w-28 rounded-md border border-border bg-surface px-2 text-xs" inputMode="decimal" name="cost" placeholder="Costo (USD)" />
                                  <SubmitButton className="min-h-10 rounded-md border border-success/40 bg-success/10 px-3 py-1.5 font-medium text-success hover:bg-success/20" size="sm" variant="ghost">Completar</SubmitButton>
                                  <details className="mt-1 w-full text-xs">
                                    <summary className="min-h-8 cursor-pointer py-1 font-semibold text-primary">
                                      {o.cost === null ? "Próximo servicio" : "Próximo servicio y motivo del costo"}
                                    </summary>
                                    <div className="grid w-56 gap-2 pt-1">
                                      <Field label="Próximo servicio (fecha)" name="nextServiceAt" required={false} type="date" />
                                      {o.assetType === "VEHICULO" ? <Field label="Próximo servicio (km)" name="nextServiceKm" required={false} type="number" /> : null}
                                      {o.cost === null ? null : <Field help="Solo si el costo final es distinto." label="Motivo del cambio de costo" maxLength={200} name="costReason" required={false} />}
                                    </div>
                                  </details>
                                </ActionForm>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState
                description={search ? "Revise lo escrito o quite la búsqueda." : "Registre órdenes de mantenimiento para controlar la disponibilidad de la flota."}
                icon={<Wrench />}
                title={search ? "Sin resultados" : "Sin órdenes de mantenimiento"}
              />
            )}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
