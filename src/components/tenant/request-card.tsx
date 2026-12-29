import { ActionForm, Badge, Collapsible, Field, SelectField, StatusBadge, SubmitButton, TextArea } from "@/components/ui";
import { cargoContact, containerDetails } from "@/lib/domain/cargo-summary";
import { TRIP_DURATION_HELP, TRIP_DURATION_HOURS } from "@/lib/domain/trip-duration";
import { requestStatusLabel, requestStatusTone } from "@/lib/ui/status";
import { formatDateShort } from "@/lib/utils";
import { confirmRequestAsTripAction, reviewRequestAction } from "@/lib/server/request-actions";
import { availableRequestActions } from "@/lib/domain/request-state-machine";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import type { ServiceRequest, CustomerAccount, ServiceType, TenantRole } from "@/generated/prisma";

type Request = ServiceRequest & { customerAccount: CustomerAccount; serviceType: ServiceType };

export function RequestCard({
  request,
  tenantSlug,
  role,
  index,
}: {
  request: Request;
  tenantSlug: string;
  role: TenantRole;
  index?: number;
}) {
  // Quien no puede resolver solicitudes las ve sin botones (AUTZ-07).
  const actions = hasPermission(role, "tenant.requests.manage") ? availableRequestActions(request.status, "OPERATIONS") : [];
  const canConvert = actions.includes("convert");
  const reviewActions = actions.filter((action) => action === "request_info" || action === "reject");
  const contact = cargoContact(request.cargoDetails);
  const contactLine = [contact.name, contact.phone].filter(Boolean).join(" · ");
  const container = containerDetails(request.cargoDetails);

  return (
    <div
      className="anim-item rounded-lg border border-border bg-surface-sunken/50 p-3.5"
      data-testid={`request-card-${request.id}`}
      style={index !== undefined ? ({ "--stagger": index } as React.CSSProperties) : undefined}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="font-mono text-sm font-bold text-foreground">{request.reference}</p>
        <StatusBadge label={requestStatusLabel[request.status]} tone={requestStatusTone[request.status]} />
      </div>
      <p className="mt-1 text-sm font-medium text-foreground">{request.customerAccount.name}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {request.origin} → {request.destination}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-faint-foreground">
        <span className="tabular-nums">{formatDateShort(request.requestedDate)}</span>
        {request.priority === "URGENT" ? <Badge tone="danger">Urgente</Badge> : null}
        <span>{request.serviceType.name}</span>
      </div>
      {contactLine ? (
        <p className="mt-2 text-xs text-foreground" data-testid={`request-contact-${request.id}`}>
          <span className="text-muted-foreground">Contacto en sitio:</span> {contactLine}
        </p>
      ) : null}
      {container.length ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs" data-testid={`request-container-${request.id}`}>
          {container.map(({ label, value }) => (
            <div className="contents" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {request.status === "INFORMATION_REQUIRED" && request.statusReason ? (
        <p className="mt-2 text-xs text-warning-strong">Esperando al cliente: {request.statusReason}</p>
      ) : null}
      {request.status === "REJECTED" || request.status === "CANCELLED" ? (
        <p className="mt-2 text-xs text-muted-foreground" data-testid={`request-closed-${request.id}`}>
          {requestStatusLabel[request.status]} el {formatDateShort(request.updatedAt)}
          {request.statusReason ? `. Motivo: ${request.statusReason}` : "."}
        </p>
      ) : null}
      {request.customerNotes ? (
        // COD-03: instrucciones del cliente y sus respuestas a «Pedir información».
        <p className="mt-2 whitespace-pre-line rounded-md border border-border bg-surface px-2.5 py-2 text-xs text-foreground" data-testid={`request-customer-notes-${request.id}`}>
          <span className="block font-semibold uppercase tracking-wide text-muted-foreground">Instrucciones y respuestas del cliente</span>
          {request.customerNotes}
        </p>
      ) : null}
      {canConvert ? (
        <ActionForm action={confirmRequestAsTripAction.bind(null, tenantSlug)} className="mt-3 grid gap-2">
          <input name="requestId" type="hidden" value={request.id} />
          <Field
            help={TRIP_DURATION_HELP}
            label="Duración estimada (horas)"
            max={TRIP_DURATION_HOURS.max}
            min={TRIP_DURATION_HOURS.min}
            name="durationHours"
            required={false}
            step="any"
            type="number"
          />
          <SubmitButton className="w-full">Confirmar y convertir</SubmitButton>
        </ActionForm>
      ) : null}
      {reviewActions.length ? (
        <div className="mt-2">
          <Collapsible summary="Pedir información o rechazar">
            <ActionForm action={reviewRequestAction.bind(null, tenantSlug)} className="grid gap-2.5">
              <input name="requestId" type="hidden" value={request.id} />
              <SelectField label="Acción" name="decision">
                {reviewActions.map((action) => (
                  <option key={action} value={action}>
                    {action === "reject" ? "Rechazar solicitud" : "Pedir información al cliente"}
                  </option>
                ))}
              </SelectField>
              <TextArea
                help="El cliente verá este mensaje en su portal."
                label="Mensaje para el cliente"
                name="reason"
                required
                rows={2}
              />
              <SubmitButton variant="secondary">Enviar</SubmitButton>
            </ActionForm>
          </Collapsible>
        </div>
      ) : null}
    </div>
  );
}
