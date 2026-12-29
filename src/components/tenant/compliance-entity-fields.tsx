"use client";

import { useState } from "react";
import { useFormReset } from "@/components/tenant/use-form-reset";
import { Field, SelectField } from "@/components/ui/field";
import { canBlockDispatch } from "@/lib/compliance/expiry";

const ENTITY_HELP: Record<string, string> = {
  TENANT: "El nombre de su empresa. Si bloquea, detiene cualquier despacho.",
  CLIENTE: "El código o el nombre del cliente.",
  CONTENEDOR: "La referencia o el número del contenedor.",
  CONDUCTOR: "El código del conductor.",
  VEHICULO: "El código o la placa del vehículo.",
  EQUIPO: "El código del equipo.",
};

/**
 * Entidad de un documento de cumplimiento. «Bloquea el despacho» solo se ofrece en los tipos que el despacho comprueba
 * (ADR-087); el servidor tampoco la guarda en los demás.
 */
export function ComplianceEntityFields({
  options,
  defaultType,
  defaultEntity,
  defaultBlocks,
}: {
  options: [value: string, label: string][];
  defaultType?: string;
  defaultEntity?: string;
  defaultBlocks?: boolean;
}) {
  const initial = defaultType ?? options[0]?.[0] ?? "";
  const [type, setType] = useState(initial);
  const anchor = useFormReset<HTMLSpanElement>(() => setType(initial));

  return (
    <>
      <span className="hidden" ref={anchor} />
      <SelectField defaultValue={defaultType} label="Tipo de entidad" name="entityType" onChange={(event) => setType(event.target.value)}>
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <Field defaultValue={defaultEntity} help={ENTITY_HELP[type] ?? "El nombre o la referencia."} label="Entidad" name="entityId" required />
      {canBlockDispatch(type) ? (
        <label className="flex items-center gap-2 text-sm text-foreground sm:col-span-2">
          <input className="size-4 rounded border-border accent-primary" defaultChecked={defaultBlocks} name="blocksDispatch" type="checkbox" />
          Bloquea el despacho si vence
        </label>
      ) : (
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Este tipo de documento no bloquea el despacho: solo avisa de su vencimiento.
        </p>
      )}
    </>
  );
}
