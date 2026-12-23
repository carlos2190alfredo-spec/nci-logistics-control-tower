"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { SelectField, TextArea } from "@/components/ui/field";

/**
 * Campos de «Cancelar o registrar excepción» (UI-08, ADR-065). Cancelar no tiene vuelta atrás y
 * pide confirmación; la entrega fallida y el reintento se envían directamente.
 */
export function TripExceptionFields({ options, reference }: { options: { value: string; label: string }[]; reference: string }) {
  const [selected, setSelected] = useState(options[0]?.value ?? "");
  return (
    <>
      <SelectField label="Acción de excepción" name="nextStatus" onChange={(event) => setSelected(event.target.value)} value={selected}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <TextArea
        help="Obligatorio. Queda en la auditoría interna; el cliente solo ve el nuevo estado."
        label="Motivo"
        name="reason"
        required
        rows={2}
      />
      {selected === "CANCELLED" ? (
        <ConfirmSubmit
          cancelLabel="Volver"
          confirmLabel="Sí, cancelar el servicio"
          label="Aplicar excepción"
          message={`¿Cancelar el servicio ${reference}? El cliente lo verá cancelado, se libera la asignación y no se puede deshacer.`}
          triggerVariant="danger"
        />
      ) : (
        <SubmitButton variant="danger">Aplicar excepción</SubmitButton>
      )}
    </>
  );
}
