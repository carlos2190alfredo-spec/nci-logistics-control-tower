import { isUuid } from "@/lib/ids";
import { notFound } from "next/navigation";
import { ArrowRight, Boxes, DollarSign, Pencil, Plus } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { RecordPhotos } from "@/components/tenant/record-photos";
import {
  Card,
  CardHeader,
  Collapsible,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  ConfirmSubmit,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
  ActionForm,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleEnabled, isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { getContainerDetail } from "@/lib/server/container-data";
import { listRecordPhotos } from "@/lib/server/record-photo-data";
import {
  addContainerChargeAction,
  closeContainerChargeAction,
  disputeContainerChargeAction,
  resolveContainerChargeDisputeAction,
  transferContainerChargeAction,
  saveContainerDatesAction,
  setContainerReleaseAction,
  transitionContainerAction,
  updateContainerAction,
  voidContainerChargeAction,
} from "@/lib/server/container-actions";
import { ContainerFields } from "@/components/tenant/container-fields";
import { getCustomerTripOptions } from "@/lib/server/customer-trip-link";
import { DISPUTED_CHARGE_PREFIX, VOIDED_CHARGE_PREFIX, isVoidedCharge } from "@/lib/containers/charge-entry";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { nextContainerStatuses } from "@/lib/containers/lifecycle";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";
import {
  containerChargeLabel,
  containerChargeStatusLabel,
  containerOperationLabel,
  containerSizeLabel,
  containerStatusLabel,
  containerStatusTone,
  containerTypeLabel,
  freeTimeRiskLabel,
  freeTimeRiskTone,
} from "@/lib/ui/containers";
import { chargeTime } from "@/lib/containers/clocks";
import { eventDay } from "@/lib/datetime";
import { formatDate, formatEventDay } from "@/lib/utils";

export const metadata = { title: "Contenedor" };

export const dynamic = "force-dynamic";

export default async function ContainerDetailPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; containerId: string }>;
}) {
  const { tenantSlug, containerId } = await params;
  if (!isUuid(containerId)) notFound();
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.view");
  if (await isModuleNotInPlan(tenant.id, "containers")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Contenedores" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "containers");

  const container = await getContainerDetail(tenant.id, containerId);
  if (!container) notFound();

  const canManage = hasPermission(membership.role, "tenant.containers.manage");
  const canCharge = hasPermission(membership.role, "tenant.containers.charges");
  const canTransfer = hasPermission(membership.role, "tenant.finance.manage") && (await isModuleEnabled(tenant.id, "finance"));
  const [linkedTrip, linkedCustomer, linkOptions] = await Promise.all([
    container.tripId
      ? getDb().trip.findFirst({ where: { id: container.tripId, tenantId: tenant.id }, select: { reference: true } })
      : null,
    container.customerAccountId
      ? getDb().customerAccount.findFirst({ where: { id: container.customerAccountId, tenantId: tenant.id }, select: { name: true } })
      : null,
    canManage ? getCustomerTripOptions(tenant.id, container) : null,
  ]);
  const photos = await listRecordPhotos(tenant.id, { containerId: container.id });
  const nextStates = nextContainerStatuses(container.status);
  const now = new Date();
  const day = (date: Date | null) => (date ? eventDay(date) : "");
  const money = (amount: number) => amount.toLocaleString("es-PA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const clocks = [
    { key: "demurrage", title: "Demora (terminal)", clock: container.clocks.demurrage, missing: "Falta la fecha de disponible o los días libres." },
    { key: "detention", title: "Detención (equipo)", clock: container.clocks.detention, missing: "Empieza con la salida (gate-out) y sus días libres." },
  ];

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
            { label: "Contenedores", href: `/t/${tenantSlug}/containers` },
            { label: container.reference },
          ]}
          description={`${containerOperationLabel[container.operationType]} · ${containerSizeLabel[container.size]} ${containerTypeLabel[container.type]}`}
          meta={<StatusBadge label={containerStatusLabel[container.status]} tone={containerStatusTone[container.status]} />}
          title={container.reference}
        />

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 gap-6">
            <Card>
              <CardHeader description="Datos de la operación." icon={<Boxes />} title="Detalle" />
              <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                {[
                  ["Cliente", linkedCustomer?.name ?? null],
                  ["Viaje", linkedTrip?.reference ?? null],
                  ["Contenedor", container.containerNumber],
                  ["Naviera", container.shippingLine],
                  ["Terminal", container.terminal],
                  ["Booking", container.booking],
                  ["BL", container.billOfLading],
                  ["Sello", container.sealNumber],
                  ["Disponible en terminal", container.availableAt ? formatEventDay(container.availableAt) : null],
                  ["Gate-in", container.gateInAt ? formatEventDay(container.gateInAt) : null],
                  ["Gate-out", container.gateOutAt ? formatEventDay(container.gateOutAt) : null],
                  ["Vacío devuelto", container.emptyReturnedAt ? formatEventDay(container.emptyReturnedAt) : null],
                  ["Cita en terminal", container.appointmentAt ? formatDate(container.appointmentAt) : null],
                  ["Retiro límite", container.pickupDeadline ? formatEventDay(container.pickupDeadline) : null],
                  ["Devolución límite", container.returnDeadline ? formatEventDay(container.returnDeadline) : null],
                  ["Peso de la carga (kg)", container.weightKg],
                  ["Tara (kg)", container.tareKg],
                  ["Peso bruto (kg)", container.grossWeightKg],
                  ["VGM (kg)", container.vgmKg],
                  ["Temperatura (°C)", container.temperatureC],
                  ["Consignatario", container.consignee],
                  ["Agente de aduanas", container.customsAgent],
                  ["Oficina de aduanas", container.customsOffice],
                  ["Régimen aduanero", container.customsRegime],
                  ["Observaciones", container.notes],
                ].map(([label, value]) => (
                  <div className="flex justify-between gap-2 border-b border-border py-1.5 sm:block sm:border-0" key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium text-foreground">{value ?? "—"}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {clocks.map(({ key, title, clock, missing }) => (
                  <div className="rounded-lg bg-surface-sunken/70 px-3 py-2.5 text-sm" data-testid={`clock-${key}`} key={key}>
                    <p className="font-semibold text-foreground">
                      {title}
                      {clock.freeDays != null ? ` · ${clock.freeDays} día(s) libres` : ""}
                    </p>
                    {clock.result ? (
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                        <StatusBadge label={freeTimeRiskLabel[clock.result.risk]} tone={freeTimeRiskTone[clock.result.risk]} />
                        <span>
                          {clock.result.chargeableDays > 0
                            ? `${clock.result.chargeableDays} día(s) facturable(s)`
                            : `${clock.result.freeDaysRemaining} día(s) libre(s) restantes`}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-1 text-muted-foreground">
                        {container.status === "CANCELADO" ? "Operación cancelada." : missing}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Días de calendario de Panamá; el día en que empieza cuenta como día 1. Confirme la regla con su terminal y naviera.
              </p>
              {linkOptions ? (
                <Collapsible className="mt-4" icon={<Pencil />} summary="Editar datos" tone="default">
                  <ServerForm
                    action={updateContainerAction.bind(null, tenantSlug)}
                    className="grid gap-3 sm:grid-cols-2"
                    key={container.updatedAt.toISOString()}
                    resetOnSuccess={false}
                    testId="container-edit"
                  >
                    <input name="containerId" type="hidden" value={container.id} />
                    <ContainerFields container={container} options={linkOptions} />
                    <div className="sm:col-span-2">
                      <SubmitButton>Guardar cambios</SubmitButton>
                    </div>
                  </ServerForm>
                </Collapsible>
              ) : null}
              {canManage ? (
                <Collapsible className="mt-4" defaultOpen icon={<Plus />} summary="Fechas y días libres" tone="default">
                  <ServerForm
                    action={saveContainerDatesAction.bind(null, tenantSlug)}
                    className="grid gap-3 sm:grid-cols-3"
                    resetOnSuccess={false}
                  >
                    <input name="containerId" type="hidden" value={container.id} />
                    <Field defaultValue={day(container.availableAt)} key={`availableAt:${day(container.availableAt)}`} label="Disponible en terminal" name="availableAt" required={false} type="date" />
                    <Field defaultValue={day(container.gateOutAt)} key={`gateOutAt:${day(container.gateOutAt)}`} label="Salida de terminal (gate-out)" name="gateOutAt" required={false} type="date" />
                    <Field defaultValue={day(container.emptyReturnedAt)} key={`emptyReturnedAt:${day(container.emptyReturnedAt)}`} label="Devolución del vacío" name="emptyReturnedAt" required={false} type="date" />
                    <Field
                      defaultValue={String(container.demurrageFreeDays ?? container.freeDays ?? "")}
                      key={`demurrageFreeDays:${container.demurrageFreeDays ?? container.freeDays ?? ""}`}
                      label="Días libres de demora"
                      min="0"
                      name="demurrageFreeDays"
                      required={false}
                      type="number"
                    />
                    <Field
                      defaultValue={String(container.detentionFreeDays ?? container.freeDays ?? "")}
                      key={`detentionFreeDays:${container.detentionFreeDays ?? container.freeDays ?? ""}`}
                      label="Días libres de detención"
                      min="0"
                      name="detentionFreeDays"
                      required={false}
                      type="number"
                    />
                    <div className="sm:col-span-3">
                      <SubmitButton>Guardar fechas</SubmitButton>
                    </div>
                  </ServerForm>
                </Collapsible>
              ) : null}
            </Card>

            <Card>
              <CardHeader description="Cargos por tiempo (demurrage, detention, almacenaje…)." icon={<DollarSign />} title="Cargos" />
              <div className="mt-4 overflow-x-auto">
                {container.charges.length ? (
                  <DataTable caption="Cargos del contenedor">
                    <TableHead>
                      <tr>
                        <TableHeaderCell>Tipo</TableHeaderCell>
                        <TableHeaderCell>Días libres</TableHeaderCell>
                        <TableHeaderCell>Tarifa/día</TableHeaderCell>
                        <TableHeaderCell>Facturable</TableHeaderCell>
                        <TableHeaderCell>Inicio</TableHeaderCell>
                        <TableHeaderCell>Monto</TableHeaderCell>
                      </tr>
                    </TableHead>
                    <TableBody>
                      {container.charges.map((ch) => {
                        const time = chargeTime(
                          { ...ch, ratePerDay: ch.ratePerDay === null ? null : Number(ch.ratePerDay) },
                          container,
                          now,
                        );
                        const open = ch.status === "PROYECTADO" || ch.status === "EN_CURSO";
                        const disputed = ch.status === "DISPUTADO";
                        const start = ch.startAt ?? (ch.type === "DEMURRAGE" ? container.availableAt : ch.type === "DETENTION" ? container.gateOutAt : null);
                        return (
                          <TableRow data-testid="container-charge" key={ch.id}>
                            <TableCell>{containerChargeLabel[ch.type]}</TableCell>
                            <TableCell numeric>{ch.freeDays}</TableCell>
                            <TableCell numeric>{ch.ratePerDay ? `${ch.currency} ${ch.ratePerDay}` : "—"}</TableCell>
                            <TableCell>{ch.billable ? "Sí" : "No"}</TableCell>
                            <TableCell numeric>{start ? formatEventDay(start) : "—"}</TableCell>
                            <TableCell numeric>
                              {disputed ? (
                                <>
                                  <span className="block">
                                    {ch.actualAmount !== null
                                      ? `${ch.currency} ${money(Number(ch.actualAmount))}`
                                      : time?.amount != null
                                        ? `${ch.currency} ${money(time.amount)} · ${time.chargeableDays} d (proyectado)`
                                        : "—"}
                                  </span>
                                  <StatusBadge label={containerChargeStatusLabel.DISPUTADO} tone="warning" />
                                  {ch.notes?.startsWith(DISPUTED_CHARGE_PREFIX) ? (
                                    <span className="block max-w-xs text-xs text-muted-foreground">{ch.notes}</span>
                                  ) : null}
                                  {canCharge ? (
                                    <ServerForm action={resolveContainerChargeDisputeAction.bind(null, tenantSlug)} className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <input name="chargeId" type="hidden" value={ch.id} />
                                      <input
                                        aria-label="Cómo se resolvió la disputa"
                                        className="w-44 rounded-md border border-border bg-surface px-2 py-1 text-xs"
                                        maxLength={200}
                                        minLength={3}
                                        name="resolution"
                                        placeholder="Cómo se resolvió"
                                        required
                                      />
                                      <button className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium hover:bg-muted" type="submit">
                                        Resolver disputa
                                      </button>
                                    </ServerForm>
                                  ) : null}
                                </>
                              ) : open ? (
                                <>
                                  <span className="block">
                                    {time?.amount != null ? `${ch.currency} ${money(time.amount)} · ${time.chargeableDays} d (proyectado)` : "—"}
                                  </span>
                                  {canCharge ? (
                                    <ServerForm action={closeContainerChargeAction.bind(null, tenantSlug)} className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <input name="chargeId" type="hidden" value={ch.id} />
                                      <input
                                        aria-label="Monto real (opcional)"
                                        className="w-28 rounded-md border border-border bg-surface px-2 py-1 text-xs"
                                        inputMode="decimal"
                                        name="actualAmount"
                                        placeholder="Monto real"
                                      />
                                      <button className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium hover:bg-muted" type="submit">
                                        Cerrar cargo
                                      </button>
                                    </ServerForm>
                                  ) : null}
                                </>
                              ) : isVoidedCharge(ch) ? (
                                <span className="block text-muted-foreground">
                                  {ch.notes?.startsWith(VOIDED_CHARGE_PREFIX) ? ch.notes : "Anulado"}
                                </span>
                              ) : (
                                <>
                                  <span className="block">
                                    {`${ch.currency} ${money(Number(ch.actualAmount ?? 0))} · ${ch.status === "CONCILIADO" ? "en las cuentas del viaje" : "cerrado"}`}
                                  </span>
                                  {canTransfer && ch.status === "CERRADO" && Number(ch.actualAmount ?? 0) > 0 ? (
                                    <ServerForm action={transferContainerChargeAction.bind(null, tenantSlug)} className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <input name="chargeId" type="hidden" value={ch.id} />
                                      <input
                                        aria-label="Referencia del viaje"
                                        className="w-28 rounded-md border border-border bg-surface px-2 py-1 text-xs"
                                        defaultValue={linkedTrip?.reference ?? ""}
                                        name="tripReference"
                                        placeholder="Viaje (ref.)"
                                        required
                                      />
                                      <select
                                        aria-label="Cobrar o pagar"
                                        className="rounded-md border border-border bg-surface px-2 py-1 text-xs"
                                        defaultValue={ch.billable ? "COBRO" : "PAGO"}
                                        name="side"
                                      >
                                        <option value="COBRO">Lo cobro al cliente</option>
                                        <option value="PAGO">Lo pago yo</option>
                                      </select>
                                      <button className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium hover:bg-muted" type="submit">
                                        Pasar al viaje
                                      </button>
                                    </ServerForm>
                                  ) : null}
                                </>
                              )}
                              {canCharge && !disputed && !isVoidedCharge(ch) ? (
                                <ServerForm action={disputeContainerChargeAction.bind(null, tenantSlug)} className="mt-1">
                                  <input name="chargeId" type="hidden" value={ch.id} />
                                  <ConfirmSubmit
                                    confirmLabel="Sí, marcar"
                                    label="Marcar en disputa"
                                    message="¿Marcar este cargo en disputa? No se podrá cerrar, anular ni pasar al viaje hasta resolverla."
                                    size="sm"
                                    variant="outline"
                                  >
                                    <input
                                      aria-label="Motivo de la disputa"
                                      className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs"
                                      maxLength={200}
                                      minLength={3}
                                      name="reason"
                                      placeholder="Motivo"
                                      required
                                    />
                                  </ConfirmSubmit>
                                </ServerForm>
                              ) : null}
                              {canCharge && !disputed && ch.status !== "CONCILIADO" && !isVoidedCharge(ch) ? (
                                <ServerForm action={voidContainerChargeAction.bind(null, tenantSlug)} className="mt-1">
                                  <input name="chargeId" type="hidden" value={ch.id} />
                                  <ConfirmSubmit
                                    confirmLabel="Sí, anular"
                                    label="Anular"
                                    message="¿Anular este cargo? Queda en cero y no se puede recuperar."
                                    size="sm"
                                  >
                                    <input
                                      aria-label="Motivo de la anulación"
                                      className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs"
                                      maxLength={200}
                                      minLength={3}
                                      name="reason"
                                      placeholder="Motivo"
                                      required
                                    />
                                  </ConfirmSubmit>
                                </ServerForm>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </DataTable>
                ) : (
                  <EmptyState compact icon={<DollarSign />} title="Sin cargos registrados" />
                )}
              </div>
              {canCharge ? (
                <Collapsible className="mt-4" icon={<Plus />} summary="Registrar cargo" tone="default">
                  <ServerForm action={addContainerChargeAction.bind(null, tenantSlug)} className="grid gap-3 sm:grid-cols-2">
                    <input name="containerId" type="hidden" value={container.id} />
                    <SelectField label="Tipo de cargo" name="type">
                      <option value="DEMURRAGE">Demurrage</option>
                      <option value="DETENTION">Detention</option>
                      <option value="ALMACENAJE_PORTUARIO">Almacenaje portuario</option>
                      <option value="ESPERA">Espera</option>
                      <option value="STANDBY">Standby</option>
                      <option value="MANIOBRAS">Maniobras</option>
                      <option value="SOBRECOSTO">Sobrecosto</option>
                      <option value="REENTREGA">Reentrega</option>
                      <option value="REPROGRAMACION">Reprogramación</option>
                      <option value="RETENCION">Retención</option>
                      <option value="TERCEROS">Cargos de terceros</option>
                    </SelectField>
                    <Field help="Vacío: los del contenedor (demora o detención)." label="Días libres" min="0" name="freeDays" required={false} type="number" />
                    <Field inputMode="decimal" label="Tarifa por día" min="0" name="ratePerDay" placeholder="150.00" required={false} step="0.01" type="number" />
                    
                    <Field help="Vacío: disponible (demora) o gate-out (detención)." label="Inicio del conteo" name="startAt" required={false} type="date" />
                    <label className="flex items-center gap-2 self-end text-sm text-foreground">
                      <input className="size-4 rounded border-border accent-primary" defaultChecked name="billable" type="checkbox" />
                      Facturable al cliente
                    </label>
                    <div className="sm:col-span-2">
                      <TextArea label="Observaciones" name="notes" />
                    </div>
                    <div className="sm:col-span-2">
                      <SubmitButton>Registrar cargo</SubmitButton>
                    </div>
                  </ServerForm>
                </Collapsible>
              ) : null}
            </Card>

            <RecordPhotos canUpload={canManage && container.status !== "CANCELADO"} photos={photos} recordId={container.id} tenantSlug={tenantSlug} type="container" />
          </div>

          <div className="grid min-w-0 content-start gap-6">
            <Card>
              <CardHeader description="Avance del ciclo de vida." icon={<ArrowRight />} title="Estado" />
              <div className="mt-4">
                <StatusBadge label={containerStatusLabel[container.status]} tone={containerStatusTone[container.status]} />
              </div>
              {canManage && nextStates.length ? (
                <ActionForm action={transitionContainerAction.bind(null, tenantSlug)} className="mt-4 grid gap-2.5">
                  <input name="containerId" type="hidden" value={container.id} />
                  <SelectField label="Siguiente estado" name="nextStatus">
                    {nextStates.map((s) => (
                      <option key={s} value={s}>
                        {containerStatusLabel[s]}
                      </option>
                    ))}
                  </SelectField>
                  <SubmitButton>Avanzar estado</SubmitButton>
                </ActionForm>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  {nextStates.length ? "Solo lectura para su rol." : "Expediente en estado final."}
                </p>
              )}
            </Card>

            <Card>
              <CardHeader description="Excepción de liberación (aduana/terminal)." icon={<Boxes />} title="Liberación" />
              <div className="mt-3">
                <StatusBadge
                  label={container.releaseStatus === "LIBERADO" ? "Liberado" : container.releaseStatus === "RECHAZADO" ? "Rechazado" : container.releaseStatus === "RETENIDO" ? "Retenido" : "Pendiente"}
                  tone={container.releaseStatus === "LIBERADO" ? "success" : container.releaseStatus === "PENDIENTE" ? "neutral" : "danger"}
                />
              </div>
              {canManage ? (
                <ActionForm action={setContainerReleaseAction.bind(null, tenantSlug)} className="mt-4 grid gap-2.5">
                  <input name="containerId" type="hidden" value={container.id} />
                  <SelectField label="Estado de liberación" name="releaseStatus">
                    <option value="PENDIENTE">Pendiente</option>
                    <option value="LIBERADO">Liberado</option>
                    <option value="RECHAZADO">Rechazado</option>
                    <option value="RETENIDO">Retenido</option>
                  </SelectField>
                  <Field label="Motivo / referencia" name="reason" required={false} />
                  <SubmitButton>Actualizar liberación</SubmitButton>
                </ActionForm>
              ) : null}
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
