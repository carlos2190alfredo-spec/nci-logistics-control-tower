import { isUuid } from "@/lib/ids";
import { notFound } from "next/navigation";
import { ArrowRight, CheckCircle2, Flame, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { RecordPhotos } from "@/components/tenant/record-photos";
import {
  Card,
  CardHeader,
  Collapsible,
  Field,
  PageHeader,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  ActionForm,
  TextArea,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { getHazmatShipment, computeHazmatReadiness } from "@/lib/server/hazmat-data";
import { listRecordPhotos } from "@/lib/server/record-photo-data";
import { CustomerTripFields } from "@/components/tenant/customer-trip-fields";
import { getCustomerTripOptions } from "@/lib/server/customer-trip-link";
import { getDb } from "@/lib/server/db";
import {
  approveHazmatDispatchAction,
  recordHazmatQuantitiesAction,
  refreshHazmatComplianceAction,
  transitionHazmatAction,
  updateHazmatShipmentAction,
} from "@/lib/server/hazmat-actions";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { canApproveHazmat, hazmatEditable, hazmatRecords, nextHazmatStatuses } from "@/lib/hazmat/lifecycle";
import { hazmatAllowsDispatch } from "@/lib/hazmat/readiness";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";
import {
  hazmatClassLabel,
  hazmatComplianceLabel,
  hazmatComplianceTone,
  hazmatStatusLabel,
  hazmatStatusTone,
} from "@/lib/ui/hazmat";
import { formatDate, sentence } from "@/lib/utils";

export const metadata = { title: "Envío peligroso" };

export const dynamic = "force-dynamic";

export default async function HazmatDetailPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; shipmentId: string }>;
}) {
  const { tenantSlug, shipmentId } = await params;
  if (!isUuid(shipmentId)) notFound();
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.hazmat.view");
  if (await isModuleNotInPlan(tenant.id, "hazmat")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Combustible / Hazmat" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "hazmat");

  const shipment = await getHazmatShipment(tenant.id, shipmentId);
  if (!shipment) notFound();

  const readiness = await computeHazmatReadiness(tenant.id, shipment);
  const photos = await listRecordPhotos(tenant.id, { hazmatShipmentId: shipment.id });
  const canManage = hasPermission(membership.role, "tenant.hazmat.manage");
  const canApprove = hasPermission(membership.role, "tenant.hazmat.approve");
  const nextStates = nextHazmatStatuses(shipment.status);
  const records = hazmatRecords(shipment.status);
  const measured = (quantity: { toString(): string } | null) => (quantity === null ? null : `${quantity} ${shipment.unit ?? ""}`.trim());
  const editOptions = canManage && hazmatEditable(shipment.status) ? await getCustomerTripOptions(tenant.id, shipment) : null;
  const [linkedCustomer, linkedTrip] = await Promise.all([
    shipment.customerAccountId
      ? getDb().customerAccount.findFirst({ where: { id: shipment.customerAccountId, tenantId: tenant.id }, select: { name: true } })
      : null,
    shipment.tripId
      ? getDb().trip.findFirst({ where: { id: shipment.tripId, tenantId: tenant.id }, select: { reference: true } })
      : null,
  ]);

  const allRequirements = [...readiness.satisfied, ...readiness.observations, ...readiness.blockingIssues];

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
            { label: "Combustible / Hazmat", href: `/t/${tenantSlug}/hazmat` },
            { label: shipment.reference },
          ]}
          description={`${shipment.productName} · ${hazmatClassLabel[shipment.hazardClass]}${shipment.unNumber ? ` · ${shipment.unNumber}` : ""}`}
          meta={<StatusBadge label={hazmatStatusLabel[shipment.status]} tone={hazmatStatusTone[shipment.status]} />}
          title={shipment.reference}
        />

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 gap-6">
            <Card>
              <CardHeader description="Datos de la orden." icon={<Flame />} title="Detalle" />
              <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                {[
                  ["Cliente", linkedCustomer?.name ?? null],
                  ["Viaje", linkedTrip?.reference ?? null],
                  ["Propietario de carga", shipment.cargoOwner],
                  ["Punto de carga", shipment.loadPoint],
                  ["Punto de entrega", shipment.deliveryPoint],
                  ["Cantidad", measured(shipment.quantity)],
                  ["Cantidad despachada", measured(shipment.dispatchedQty)],
                  ["Cantidad recibida", measured(shipment.receivedQty)],
                  ["Lote", shipment.lot],
                  ["Contactos de emergencia", shipment.emergencyContacts],
                  ["Conductor", shipment.driverCode],
                  ["Cabezal", shipment.vehicleCode],
                  ["Cisterna", shipment.tankCode],
                  ["Ruta autorizada", shipment.authorizedRoute],
                  ["Horario autorizado", shipment.authorizedSchedule],
                  ["Hoja de seguridad", shipment.safetyDataSheetRef],
                  ["Plan de contingencia", shipment.contingencyPlanRef],
                  ["Aprobado", shipment.approvedAt ? formatDate(shipment.approvedAt) : null],
                ].map(([label, value]) => (
                  <div className="flex justify-between gap-2 border-b border-border py-1.5 sm:block sm:border-0" key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="whitespace-pre-line font-medium text-foreground">{value ?? "—"}</dd>
                  </div>
                ))}
              </dl>
              {editOptions ? (
                <Collapsible className="mt-4" summary="Editar orden" tone="default">
                  <ServerForm
                    action={updateHazmatShipmentAction.bind(null, tenantSlug)}
                    className="grid gap-3 sm:grid-cols-2"
                    resetOnSuccess={false}
                  >
                    <input name="shipmentId" type="hidden" value={shipment.id} />
                    <Field defaultValue={shipment.productName} key={`productName:${shipment.productName}`} label="Producto" name="productName" />
                    <Field defaultValue={shipment.unNumber ?? ""} key={`unNumber:${shipment.unNumber ?? ""}`} label="Número ONU" name="unNumber" required={false} />
                    <SelectField defaultValue={shipment.hazardClass} key={`hazardClass:${shipment.hazardClass}`} label="Clase de peligro" name="hazardClass">
                      {Object.entries(hazmatClassLabel).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </SelectField>
                    <Field defaultValue={shipment.quantity?.toString() ?? ""} inputMode="decimal" key={`quantity:${shipment.quantity ?? ""}`} label="Cantidad" name="quantity" required={false} />
                    <Field defaultValue={shipment.unit ?? ""} key={`unit:${shipment.unit ?? ""}`} label="Unidad" name="unit" required={false} />
                    <CustomerTripFields
                      customerAccountId={shipment.customerAccountId}
                      key={`link:${shipment.customerAccountId ?? ""}:${shipment.tripId ?? ""}`}
                      listId="hazmat-trips-edit"
                      options={editOptions}
                    />
                    {(
                      [
                        ["Conductor (código)", "driverCode"],
                        ["Cabezal (código)", "vehicleCode"],
                        ["Cisterna (código)", "tankCode"],
                        ["Hoja de seguridad", "safetyDataSheetRef"],
                        ["Ruta autorizada", "authorizedRoute"],
                        ["Horario autorizado", "authorizedSchedule"],
                        ["Plan de contingencia", "contingencyPlanRef"],
                        ["Punto de carga", "loadPoint"],
                        ["Punto de entrega", "deliveryPoint"],
                        ["Lote", "lot"],
                      ] as const
                    ).map(([label, name]) => (
                      <Field defaultValue={shipment[name] ?? ""} key={`${name}:${shipment[name] ?? ""}`} label={label} name={name} required={false} />
                    ))}
                    <div className="sm:col-span-2">
                      <TextArea
                        defaultValue={shipment.emergencyContacts ?? ""}
                        help="Nombre y teléfono de quien atiende una emergencia."
                        key={`emergency:${shipment.emergencyContacts ?? ""}`}
                        label="Contactos de emergencia"
                        maxLength={500}
                        name="emergencyContacts"
                        rows={2}
                      />
                    </div>
                    {shipment.approvedAt ? (
                      <p className="text-sm text-warning-foreground sm:col-span-2">
                        Guardar cambios retira la aprobación: habrá que aprobar de nuevo.
                      </p>
                    ) : null}
                    <div className="sm:col-span-2">
                      <SubmitButton>Guardar cambios</SubmitButton>
                    </div>
                  </ServerForm>
                </Collapsible>
              ) : null}
              {canManage && records.dispatched ? (
                <Collapsible className="mt-4" defaultOpen summary="Cantidades despachada y recibida" tone="default">
                  <ServerForm
                    action={recordHazmatQuantitiesAction.bind(null, tenantSlug)}
                    className="grid gap-3 sm:grid-cols-3"
                    resetOnSuccess={false}
                    testId="hazmat-quantities"
                  >
                    <input name="shipmentId" type="hidden" value={shipment.id} />
                    <Field defaultValue={shipment.dispatchedQty?.toString() ?? ""} inputMode="decimal" key={`dispatched:${shipment.dispatchedQty ?? ""}`} label="Cantidad despachada" name="dispatchedQty" required={false} />
                    {records.received ? (
                      <Field defaultValue={shipment.receivedQty?.toString() ?? ""} inputMode="decimal" key={`received:${shipment.receivedQty ?? ""}`} label="Cantidad recibida" name="receivedQty" required={false} />
                    ) : null}
                    <Field defaultValue={shipment.lot ?? ""} key={`lot-record:${shipment.lot ?? ""}`} label="Lote" maxLength={80} name="lot" required={false} />
                    <div className="sm:col-span-3">
                      <SubmitButton variant="secondary">Guardar cantidades</SubmitButton>
                    </div>
                  </ServerForm>
                </Collapsible>
              ) : null}
            </Card>

            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <CardHeader description="Requisitos verificados de forma determinista." icon={<ShieldCheck />} title="Aptitud de cumplimiento" />
                <StatusBadge label={hazmatComplianceLabel[readiness.state]} tone={hazmatComplianceTone[readiness.state]} />
              </div>
              <ul className="mt-4 grid gap-2">
                {allRequirements.map((req) => {
                  const ok = req.present && req.valid;
                  return (
                    <li className="flex items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 text-sm" key={req.key}>
                      {ok ? (
                        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                      ) : (
                        <XCircle aria-hidden className={`mt-0.5 size-4 shrink-0 ${req.blocking ? "text-danger" : "text-warning"}`} />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{req.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {ok
                            ? "Cumple"
                            : !req.present
                              ? "Falta documento/dato"
                              : "Documento no vigente"}
                          {req.blocking ? " · bloquea despacho" : " · observación"}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {canManage ? (
                <ActionForm action={refreshHazmatComplianceAction.bind(null, tenantSlug)} className="mt-4">
                  <input name="shipmentId" type="hidden" value={shipment.id} />
                  <SubmitButton className="min-h-9 text-sm" size="sm" variant="outline">
                    <RefreshCw aria-hidden className="size-4" />
                    Recalcular cumplimiento
                  </SubmitButton>
                </ActionForm>
              ) : null}
            </Card>

            <RecordPhotos canUpload={canManage && shipment.status !== "CANCELADA"} photos={photos} recordId={shipment.id} tenantSlug={tenantSlug} type="hazmat" />
          </div>

          <div className="grid min-w-0 content-start gap-6">
            <Card>
              <CardHeader description="Aprobación de despacho (decisión humana auditada)." icon={<ShieldCheck />} title="Aprobación" />
              <div className="mt-3">
                <StatusBadge label={hazmatComplianceLabel[readiness.state]} tone={hazmatComplianceTone[readiness.state]} />
              </div>
              {shipment.approvedAt ? (
                <p className="mt-3 text-sm text-success">{sentence(`Despacho aprobado ${formatDate(shipment.approvedAt)}`)}</p>
              ) : !canApprove ? (
                <p className="mt-3 text-sm text-muted-foreground">Requiere rol de seguridad/administración.</p>
              ) : !canApproveHazmat(shipment.status, shipment.approvedAt) ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  {nextStates.length
                    ? `La aprobación se habilita en «${hazmatStatusLabel.ELEGIBILIDAD_CALCULADA}».`
                    : "Expediente en estado final."}
                </p>
              ) : hazmatAllowsDispatch(readiness.state) ? (
                <ServerForm action={approveHazmatDispatchAction.bind(null, tenantSlug)} className="mt-4">
                  <input name="shipmentId" type="hidden" value={shipment.id} />
                  <SubmitButton>Aprobar despacho</SubmitButton>
                </ServerForm>
              ) : (
                <p className="mt-3 text-sm text-danger">
                  No cumple los requisitos bloqueantes. Resuelva la documentación antes de aprobar.
                </p>
              )}
            </Card>

            <Card>
              <CardHeader description="Avance del ciclo de vida." icon={<ArrowRight />} title="Estado" />
              <div className="mt-4">
                <StatusBadge label={hazmatStatusLabel[shipment.status]} tone={hazmatStatusTone[shipment.status]} />
              </div>
              {canManage && nextStates.length ? (
                <ServerForm action={transitionHazmatAction.bind(null, tenantSlug)} className="mt-4 grid gap-2.5">
                  <input name="shipmentId" type="hidden" value={shipment.id} />
                  {/* La clave recrea el desplegable al cambiar de estado: si no, el navegador se quedaría en «Cancelada». */}
                  <SelectField key={shipment.status} label="Siguiente estado" name="nextStatus">
                    {nextStates.map((s) => (
                      <option key={s} value={s}>
                        {hazmatStatusLabel[s]}
                      </option>
                    ))}
                  </SelectField>
                  <SubmitButton>Avanzar estado</SubmitButton>
                </ServerForm>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  {nextStates.length ? "Solo lectura para su rol." : "Expediente en estado final."}
                </p>
              )}
              {!shipment.approvedAt ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  El despacho (unidad despachada) requiere aprobación previa.
                </p>
              ) : null}
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
