"use client";

import { useActionState } from "react";
import { OfflineForm } from "@/components/offline/offline-form";
import { IncidentTypeFields } from "@/components/tenant/incident-type-fields";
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
  requiresReview,
}: {
  tripId: string;
  action: (previous: ActionResult, formData: FormData) => Promise<ActionResult>;
  /** El mensaje queda pendiente hasta que alguien lo publique. */
  requiresReview: boolean;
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
      <IncidentTypeFields />
      <TextArea help="Solo la ve su equipo." label="Descripción interna" maxLength={500} name="internalDescription" />
      <TextArea
        help={requiresReview ? "Operaciones lo revisa antes de que el cliente lo vea en su portal." : "El cliente verá este mensaje en su portal."}
        label={requiresReview ? "Mensaje para el cliente" : "Incidencia visible al cliente"}
        maxLength={500}
        name="customerMessage"
      />
      <SubmitButton variant="accent">Registrar incidencia</SubmitButton>
      {result.status === "error" ? <Alert tone="danger">{result.message}</Alert> : null}
      {result.status === "success" ? <Alert tone="success">{result.message}</Alert> : null}
    </OfflineForm>
  );
}
