"use client";

import { useActionState } from "react";
import { OfflineForm } from "@/components/offline/offline-form";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/button";
import { TextArea } from "@/components/ui/field";
import { idleActionResult, type ActionResult } from "@/lib/server/action-result";

/**
 * Formulario de incidencia para operaciones. Usa la cola offline generica:
 * si hay conexion envia normal al server action; si no, encola y sincroniza
 * al recuperar senal. El actionId "incident.report" debe existir en
 * SYNC_ACTION_REGISTRY.
 */
export function OperationsIncidentForm({
  tripId,
  action,
}: {
  tripId: string;
  action: (previous: ActionResult, formData: FormData) => Promise<ActionResult>;
}) {
  const [result, submit] = useActionState(action, idleActionResult);
  return (
    <OfflineForm
      action={submit}
      actionId="incident.report"
      className="grid gap-2.5"
      offlineLabel="Registrar incidencia"
      offlineToast="Incidencia guardada localmente. Se enviará al recuperar conexión."
    >
      <input name="tripId" type="hidden" value={tripId} />
      <input name="category" type="hidden" value="Retraso" />
      <TextArea
        help="El cliente verá este mensaje en su portal."
        label="Incidencia visible al cliente"
        maxLength={500}
        name="customerMessage"
      />
      <SubmitButton variant="accent">Registrar incidencia</SubmitButton>
      {result.status === "error" ? <Alert tone="danger">{result.message}</Alert> : null}
    </OfflineForm>
  );
}
