import { SelectField } from "@/components/ui/field";
import { INCIDENT_CATEGORIES, INCIDENT_PRIORITIES } from "@/lib/domain/incident-followup";
import { incidentPriorityLabel } from "@/lib/ui/status";

/** Tipo y gravedad de una incidencia: iguales al registrarla y al corregirla. */
export function IncidentTypeFields({ category = "Retraso", priority = "MEDIUM" }: { category?: string; priority?: string }) {
  // Un tipo anterior a la lista se conserva mientras nadie lo cambie.
  const categories: string[] = (INCIDENT_CATEGORIES as readonly string[]).includes(category) ? [...INCIDENT_CATEGORIES] : [category, ...INCIDENT_CATEGORIES];
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      <SelectField defaultValue={category} label="Tipo de incidencia" name="category">
        {categories.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </SelectField>
      <SelectField defaultValue={priority} label="Gravedad" name="priority">
        {INCIDENT_PRIORITIES.map((option) => (
          <option key={option} value={option}>
            {incidentPriorityLabel[option]}
          </option>
        ))}
      </SelectField>
    </div>
  );
}
