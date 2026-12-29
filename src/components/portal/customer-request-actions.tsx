import { ActionForm, Collapsible, ConfirmSubmit, SubmitButton, TextArea } from "@/components/ui";
import type { ServiceRequest } from "@/generated/prisma";
import { availableRequestActions } from "@/lib/domain/request-state-machine";
import { customerRequestAction } from "@/lib/server/request-actions";

/** Acciones del cliente sobre su solicitud segun el estado (ADR-035). */
export function CustomerRequestActions({
  request,
  tenantSlug,
  canAct,
  draftInForm = false,
}: {
  request: ServiceRequest;
  tenantSlug: string;
  canAct: boolean;
  /** El detalle de un borrador lo envía desde su propio formulario. */
  draftInForm?: boolean;
}) {
  // Solo CUSTOMER_ADMIN modifica solicitudes; el servidor lo vuelve a exigir.
  const actions = canAct
    ? availableRequestActions(request.status, "CUSTOMER").filter((action) => !(draftInForm && action === "submit_draft"))
    : [];
  const showReason =
    (request.status === "REJECTED" ||
      request.status === "INFORMATION_REQUIRED") &&
    request.statusReason;
  if (!actions.length && !showReason) return null;
  return (
    <div className="grid w-full gap-2">
      {showReason ? (
        <p
          className={
            request.status === "REJECTED"
              ? "text-sm text-danger-strong"
              : "text-sm text-warning-strong"
          }
        >
          {request.status === "REJECTED"
            ? "Motivo del rechazo: "
            : "Operaciones necesita: "}
          {request.statusReason}
        </p>
      ) : null}
      {actions.includes("provide_info") ? (
        <ActionForm
          action={customerRequestAction.bind(null, tenantSlug)}
          className="grid gap-2"
        >
          <input name="requestId" type="hidden" value={request.id} />
          <input name="decision" type="hidden" value="provide_info" />
          <TextArea label="Su respuesta" name="reason" required rows={2} />
          <SubmitButton variant="secondary">Enviar respuesta</SubmitButton>
        </ActionForm>
      ) : null}
      {actions.includes("submit_draft") ? (
        <ActionForm
          action={customerRequestAction.bind(null, tenantSlug)}
          className="grid gap-2"
        >
          <input name="requestId" type="hidden" value={request.id} />
          <input name="decision" type="hidden" value="submit_draft" />
          <SubmitButton variant="secondary">
            Enviar borrador a operaciones
          </SubmitButton>
        </ActionForm>
      ) : null}
      {actions.includes("cancel") ? (
        <Collapsible summary="Cancelar solicitud">
          <ActionForm
            action={customerRequestAction.bind(null, tenantSlug)}
            className="grid gap-2"
          >
            <input name="requestId" type="hidden" value={request.id} />
            <input name="decision" type="hidden" value="cancel" />
            <TextArea label="Motivo (opcional)" name="reason" rows={2} />
            <ConfirmSubmit
              cancelLabel="Volver"
              confirmLabel="Sí, cancelar la solicitud"
              label="Cancelar solicitud"
              message={`¿Cancelar la solicitud ${request.reference}? No se puede deshacer; para pedir el servicio tendrá que crear otra.`}
              triggerVariant="danger"
            />
          </ActionForm>
        </Collapsible>
      ) : null}
    </div>
  );
}
