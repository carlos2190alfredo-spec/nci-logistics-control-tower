"use client";

import { Field, SelectField, ServerForm, SubmitButton } from "@/components/ui";
import type { ActionResult } from "@/lib/server/action-result";

type Action = (previous: ActionResult, formData: FormData) => Promise<ActionResult>;
type Option = { value: string; label: string };

/** Alta o cambio de la tarifa de un cliente para un tipo de servicio (ADR-042). */
export function RateCardForm({ action, customers, services }: { action: Action; customers: Option[]; services: Option[] }) {
  return (
    <ServerForm action={action} className="grid items-start gap-3 sm:grid-cols-3" label="Tarifa por cliente y servicio" resetOnSuccess testId="rate-card-form">
      <SelectField label="Cliente" name="customerAccountId" options={customers} placeholder="Seleccione un cliente" required />
      <SelectField label="Tipo de servicio" name="serviceTypeId" options={services} placeholder="Seleccione un servicio" required />
      <Field
        help="En dólares (USD), sin ITBMS. Ej.: 1250.50"
        inputMode="decimal"
        label="Tarifa por viaje"
        maxLength={12}
        name="amount"
        placeholder="0.00"
      />
      <div className="sm:col-span-3">
        <SubmitButton>Guardar tarifa</SubmitButton>
      </div>
    </ServerForm>
  );
}

/** Marca un viaje como facturado; la referencia es la que el contador usa en su propio sistema. */
export function MarkBilledForm({ action, reference }: { action: Action; reference: string }) {
  return (
    <ServerForm action={action} className="flex flex-wrap items-end gap-2" label={`Marcar ${reference} como facturado`} resetOnSuccess testId={`mark-billed-${reference}`}>
      <Field className="w-40" label="N.º de factura (opcional)" maxLength={40} name="invoiceRef" required={false} />
      <SubmitButton size="sm" variant="outline">Marcar facturado</SubmitButton>
    </ServerForm>
  );
}

/** Anula una línea financiera con su motivo (ADR-063). No se puede deshacer: se registra una línea nueva. */
export function VoidLineForm({ action, label }: { action: Action; label: string }) {
  return (
    <ServerForm action={action} className="flex flex-wrap items-end gap-2" label={`Anular ${label}`} testId="void-line-form">
      <Field className="w-52" label="Motivo" maxLength={300} name="reason" />
      <SubmitButton size="sm" variant="outline">Anular línea</SubmitButton>
    </ServerForm>
  );
}

/** Deshace una marca de «facturado» con su motivo (FIN-09). */
export function AnnulMarkForm({ action, reference }: { action: Action; reference: string }) {
  return (
    <ServerForm action={action} className="flex flex-wrap items-end gap-2" label={`Anular la marca de ${reference}`} testId={`annul-mark-${reference}`}>
      <Field className="w-52" label="Motivo" maxLength={300} name="reason" />
      <SubmitButton size="sm" variant="outline">Anular marca</SubmitButton>
    </ServerForm>
  );
}
