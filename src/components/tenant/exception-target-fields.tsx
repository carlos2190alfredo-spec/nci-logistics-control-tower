"use client";

import { useState } from "react";
import { useFormReset } from "@/components/tenant/use-form-reset";
import { SelectField, type SelectOption } from "@/components/ui/field";

/** Alcance y objetivo de una excepción de despacho: el viaje o el activo se eligen de una lista (ADR-087). */
export function ExceptionTargetFields({ assets, trips }: { assets: SelectOption[]; trips: SelectOption[] }) {
  const [scope, setScope] = useState("ASSET");
  const anchor = useFormReset<HTMLSpanElement>(() => setScope("ASSET"));
  const byTrip = scope === "TRIP";

  return (
    <>
      <span className="hidden" ref={anchor} />
      <SelectField label="Alcance" name="scope" onChange={(event) => setScope(event.target.value)}>
        <option value="ASSET">Activo</option>
        <option value="TRIP">Viaje específico</option>
      </SelectField>
      <SelectField
        help={byTrip ? "Solo ese viaje. Cubre también los documentos de la empresa, el cliente y el contenedor." : "Vale para todos los viajes con ese activo."}
        key={scope}
        label={byTrip ? "Viaje" : "Activo exceptuado"}
        name="targetKey"
        options={byTrip ? trips : assets}
        placeholder={byTrip ? "Elija un viaje" : "Elija un vehículo, equipo o conductor"}
        required
      />
    </>
  );
}
