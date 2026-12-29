import { Eye, EyeOff } from "lucide-react";
import { ActionForm, Badge, Collapsible, ConfirmSubmit, Field, SelectField, StatusBadge, SubmitButton, TextArea } from "@/components/ui";
import { IncidentTypeFields } from "@/components/tenant/incident-type-fields";
import { toTenantLocalInput } from "@/lib/datetime";
import {
  incidentDueAt,
  incidentFollowUpLabel,
  incidentFollowUps,
  isCustomerMessagePending,
  isIncidentFinished,
  isIncidentOverdue,
} from "@/lib/domain/incident-followup";
import { LATE_INCIDENT_PREFIX } from "@/lib/domain/reassign";
import {
  approveCustomerMessageAction,
  discardCustomerMessageAction,
  followUpIncidentAction,
  updateIncidentDetailsAction,
} from "@/lib/server/incident-actions";
import {
  incidentPriorityLabel,
  incidentPriorityTone,
  incidentStatusLabel,
  incidentStatusTone,
} from "@/lib/ui/status";
import { formatDate, formatDateShort } from "@/lib/utils";
import type { Incident } from "@/generated/prisma";

type IncidentWithTrip = Incident & { trip: { reference: string } | null };

export function IncidentCard({
  incident,
  followUpSlug,
  reviewSlug,
}: {
  incident: IncidentWithTrip;
  /** Empresa en la que la persona puede marcar el seguimiento; sin ella la tarjeta es de solo lectura. */
  followUpSlug?: string;
  /** Empresa en la que la persona puede publicar o descartar el mensaje pendiente para el cliente. */
  reviewSlug?: string;
}) {
  const followUps = followUpSlug ? incidentFollowUps(incident.status) : [];
  // ADR-072: lo entregó quien ya no llevaba el viaje.
  const late = incident.internalDescription.startsWith(LATE_INCIDENT_PREFIX);
  // ADR-077: el mensaje sin publicar va aparte; arriba queda lo que se anotó para la operación.
  const pending = isCustomerMessagePending(incident);
  const description = late ? incident.internalDescription.slice(LATE_INCIDENT_PREFIX.length) : incident.internalDescription;
  const published = !pending && incident.customerMessage !== description ? incident.customerMessage : null;
  const finished = isIncidentFinished(incident.status);
  const overdue = isIncidentOverdue(incident);
  const dueAt = incidentDueAt(incident);
  const analysis = [
    ["Causa raíz", incident.rootCause],
    ["Medidas correctivas", incident.correctiveAction],
  ].filter(([, value]) => value);
  return (
    <div className="rounded-lg border border-border p-3.5" data-testid={`incident-card-${incident.id}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{incident.category}</p>
        <StatusBadge label={incidentStatusLabel[incident.status]} tone={incidentStatusTone[incident.status]} />
      </div>
      {late ? <StatusBadge label="Subido tras el cambio" tone="warning" /> : null}
      {overdue ? <StatusBadge label="Vencida" tone="danger" /> : null}
      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{description}</p>
      {published ? (
        <p className="mt-1 line-clamp-2 text-sm text-foreground">
          <span className="font-semibold">Al cliente:</span> {published}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint-foreground">
        <Badge tone={incidentPriorityTone[incident.priority]}>
          {incidentPriorityLabel[incident.priority]}
        </Badge>
        {incident.trip ? <span className="font-mono">{incident.trip.reference}</span> : null}
        <span className="tabular-nums">{formatDateShort(incident.createdAt)}</span>
        {!finished ? (
          <span className="tabular-nums">Límite {formatDate(dueAt)}</span>
        ) : incident.resolvedAt ? (
          <span className="tabular-nums">Resuelta {formatDate(incident.resolvedAt)}</span>
        ) : null}
        <span className="inline-flex items-center gap-1">
          {incident.visibleToCustomer ? (
            <>
              <Eye aria-hidden className="size-3" /> Visible al cliente
            </>
          ) : (
            <>
              <EyeOff aria-hidden className="size-3" /> Interna
            </>
          )}
        </span>
      </div>
      {incident.resolution ? (
        <p className="mt-2 whitespace-pre-line rounded-md border border-border bg-surface-sunken/60 px-2.5 py-2 text-xs text-foreground">
          <span className="block font-semibold uppercase tracking-wide text-muted-foreground">Nota interna</span>
          {incident.resolution}
        </p>
      ) : null}
      {analysis.length ? (
        <dl className="mt-2 grid gap-1.5 rounded-md border border-border bg-surface-sunken/60 px-2.5 py-2 text-xs">
          {analysis.map(([label, value]) => (
            <div key={label}>
              <dt className="font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
              <dd className="whitespace-pre-line break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {pending ? (
        <div className="mt-2.5 grid gap-2 rounded-md border border-warning/30 bg-warning-soft/60 p-2.5" data-testid="customer-message-review">
          <p className="text-xs font-semibold text-warning-strong">Mensaje para el cliente por revisar</p>
          {reviewSlug ? (
            <>
              <ActionForm action={approveCustomerMessageAction.bind(null, reviewSlug)} className="grid gap-2">
                <input name="incidentId" type="hidden" value={incident.id} />
                <TextArea
                  defaultValue={incident.customerMessage ?? ""}
                  help="Puede corregirlo. El cliente no lo ve hasta que lo publique."
                  label="Mensaje para el cliente"
                  maxLength={500}
                  name="message"
                  required
                  rows={3}
                />
                <SubmitButton variant="success">Publicar para el cliente</SubmitButton>
              </ActionForm>
              <ActionForm action={discardCustomerMessageAction.bind(null, reviewSlug)}>
                <input name="incidentId" type="hidden" value={incident.id} />
                <ConfirmSubmit
                  confirmLabel="Sí, descartar"
                  label="Descartar mensaje"
                  message="¿Descartar este mensaje? El cliente no lo verá; la incidencia se conserva."
                />
              </ActionForm>
            </>
          ) : (
            <p className="text-sm break-words text-foreground">{incident.customerMessage}</p>
          )}
        </div>
      ) : null}
      {followUpSlug && followUps.length ? (
        <Collapsible className="mt-2.5" summary="Atender o resolver">
          <ActionForm action={followUpIncidentAction.bind(null, followUpSlug)} className="grid gap-2.5">
            <input name="incidentId" type="hidden" value={incident.id} />
            <SelectField label="Marcar como" name="status">
              {followUps.map((status) => (
                <option key={status} value={status}>
                  {incidentFollowUpLabel[status]}
                </option>
              ))}
            </SelectField>
            <TextArea help="Obligatoria. Solo la ve su equipo; el cliente solo ve el estado." label="Nota interna" name="note" required rows={2} />
            <SubmitButton variant="secondary">Guardar seguimiento</SubmitButton>
          </ActionForm>
        </Collapsible>
      ) : null}
      {followUpSlug ? (
        <Collapsible className="mt-2.5" summary={finished ? "Tipo, causa y medidas" : "Tipo, causa y fecha límite"}>
          <ActionForm action={updateIncidentDetailsAction.bind(null, followUpSlug)} className="grid gap-2.5">
            <input name="incidentId" type="hidden" value={incident.id} />
            <IncidentTypeFields category={incident.category} key={`type:${incident.category}:${incident.priority}`} priority={incident.priority} />
            <TextArea defaultValue={incident.rootCause ?? ""} key={`cause:${incident.rootCause ?? ""}`} label="Causa raíz" maxLength={1000} name="rootCause" rows={2} />
            <TextArea
              defaultValue={incident.correctiveAction ?? ""}
              help="Solo lo ve su equipo."
              key={`corrective:${incident.correctiveAction ?? ""}`}
              label="Medidas correctivas"
              maxLength={1000}
              name="correctiveAction"
              rows={2}
            />
            {finished ? null : (
              <Field
                defaultValue={toTenantLocalInput(dueAt)}
                help="Vacía: la que corresponde a su prioridad."
                key={`due:${dueAt.getTime()}`}
                label="Fecha límite"
                name="dueAt"
                required={false}
                type="datetime-local"
              />
            )}
            <SubmitButton variant="outline">Guardar detalle</SubmitButton>
          </ActionForm>
        </Collapsible>
      ) : null}
    </div>
  );
}
