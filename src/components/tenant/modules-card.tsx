import { Puzzle } from "lucide-react";
import { Badge, Card, CardHeader } from "@/components/ui";
import { ActionForm } from "@/components/ui/action-form";
import { OPTIONAL_MODULES, type OptionalModuleKey } from "@/lib/modules";
import { setTenantModuleAction } from "@/lib/server/module-actions";

/**
 * Módulos opcionales del tenant (ADR-039): el dueño o administrador enciende solo lo
 * que su operación usa. Apagar un módulo oculta la sección; los datos se conservan.
 */
export function ModulesCard({
  tenantSlug,
  enabled,
  locked = [],
  notInPlan = [],
}: {
  tenantSlug: string;
  enabled: OptionalModuleKey[];
  /** Módulos que este despliegue no permite encender todavía (p. ej. pendientes de revisión legal). */
  locked?: OptionalModuleKey[];
  /** Módulos que el plan de la empresa no incluye (AUTZ-06). */
  notInPlan?: OptionalModuleKey[];
}) {
  const on = new Set(enabled);
  const action = setTenantModuleAction.bind(null, tenantSlug);
  return (
    <Card id="modulos">
      <CardHeader
        description="Active solo lo que su operación usa. Al apagar un módulo se oculta la sección; sus datos se conservan."
        icon={<Puzzle />}
        title="Módulos"
      />
      <ul className="mt-4 grid gap-3">
        {OPTIONAL_MODULES.map((module) => {
          const isOn = on.has(module.key);
          const isLocked = locked.includes(module.key);
          const excluded = notInPlan.includes(module.key);
          return (
            <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3" key={module.key}>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">
                  {module.label}{" "}
                  <Badge tone={isOn ? "success" : "neutral"}>{excluded ? "No incluido en su plan" : isOn ? "Activo" : "Apagado"}</Badge>
                </p>
                <p className="text-xs text-muted-foreground">{module.description}</p>
                {isLocked ? (
                  <p className="mt-1 text-xs font-semibold text-foreground">
                    Bloqueado: el texto de consentimiento está pendiente de revisión legal.
                  </p>
                ) : null}
              </div>
              {isLocked || excluded ? null : <ActionForm action={action} className="shrink-0">
                <input name="module" type="hidden" value={module.key} />
                <input name="enabled" type="hidden" value={isOn ? "false" : "true"} />
                <button
                  className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
                  type="submit"
                >
                  {isOn ? "Apagar" : "Activar"}
                </button>
              </ActionForm>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
