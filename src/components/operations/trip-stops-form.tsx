"use client";

import { useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/button";
import { buttonStyles } from "@/components/ui/button-styles";
import { Field, SelectField, TextArea } from "@/components/ui/field";
import { MAX_TRIP_STOPS, TRIP_STOP_LIMITS, TRIP_STOP_TYPE_LABEL, TRIP_STOP_TYPES } from "@/lib/domain/trip-stops";
import { saveTripStopsAction } from "@/lib/server/route-actions";

export type TripStopDraft = {
  id?: string;
  type: string;
  label: string;
  addressText: string;
  contactName: string;
  contactPhone: string;
  instructions: string;
};

/** Lista de paradas de un viaje. Se guarda completa, en el orden en que se ve. */
export function TripStopsForm({ tenantSlug, tripId, stops }: { tenantSlug: string; tripId: string; stops: TripStopDraft[] }) {
  const [rows, setRows] = useState(() => stops.map((stop, key) => ({ ...stop, key })));
  const [nextKey, setNextKey] = useState(stops.length);

  const update = (key: number, field: keyof TripStopDraft, value: string) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
  const moveUp = (index: number) =>
    setRows((current) => current.map((row, i) => (i === index - 1 ? current[index] : i === index ? current[index - 1] : row)));
  const add = () => {
    setRows((current) => [
      ...current,
      { key: nextKey, type: "DELIVERY", label: "", addressText: "", contactName: "", contactPhone: "", instructions: "" },
    ]);
    setNextKey((key) => key + 1);
  };

  return (
    <ActionForm action={saveTripStopsAction} className="grid gap-3">
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="tripId" type="hidden" value={tripId} />
      <input name="stops" type="hidden" value={JSON.stringify(rows.map((row) => ({ ...row, key: undefined })))} />
      {rows.map((row, index) => (
        <fieldset className="grid gap-2.5 rounded-lg border border-border p-3" key={row.key}>
          <legend className="px-1 text-sm font-semibold text-foreground">Parada {index + 1}</legend>
          <SelectField label="Tipo" name={`stop-${row.key}-type`} onChange={(event) => update(row.key, "type", event.target.value)} value={row.type}>
            {TRIP_STOP_TYPES.map((type) => (
              <option key={type} value={type}>
                {TRIP_STOP_TYPE_LABEL[type]}
              </option>
            ))}
          </SelectField>
          <Field label="Dirección" maxLength={TRIP_STOP_LIMITS.address} name={`stop-${row.key}-address`} onChange={(event) => update(row.key, "addressText", event.target.value)} value={row.addressText} />
          <Field label="Nombre del sitio" maxLength={TRIP_STOP_LIMITS.label} name={`stop-${row.key}-label`} onChange={(event) => update(row.key, "label", event.target.value)} required={false} value={row.label} />
          <Field label="Persona de contacto" maxLength={TRIP_STOP_LIMITS.contactName} name={`stop-${row.key}-contact`} onChange={(event) => update(row.key, "contactName", event.target.value)} required={false} value={row.contactName} />
          <Field label="Teléfono" maxLength={TRIP_STOP_LIMITS.contactPhone} name={`stop-${row.key}-phone`} onChange={(event) => update(row.key, "contactPhone", event.target.value)} required={false} type="tel" value={row.contactPhone} />
          <TextArea label="Instrucciones" maxLength={TRIP_STOP_LIMITS.instructions} name={`stop-${row.key}-instructions`} onChange={(event) => update(row.key, "instructions", event.target.value)} rows={2} value={row.instructions} />
          <div className="flex flex-wrap gap-2">
            {index > 0 ? (
              <button className={buttonStyles({ variant: "ghost", size: "sm" })} onClick={() => moveUp(index)} type="button">
                Subir
              </button>
            ) : null}
            <button className={buttonStyles({ variant: "ghost", size: "sm" })} onClick={() => setRows((current) => current.filter((other) => other.key !== row.key))} type="button">
              Quitar parada {index + 1}
            </button>
          </div>
        </fieldset>
      ))}
      {rows.length < MAX_TRIP_STOPS ? (
        <button className={buttonStyles({ variant: "outline" })} onClick={add} type="button">
          Agregar parada
        </button>
      ) : null}
      <p className="text-xs text-muted-foreground">El conductor ve las paradas en este orden, con su contacto e instrucciones.</p>
      <SubmitButton variant="secondary">Guardar paradas</SubmitButton>
    </ActionForm>
  );
}
