"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useOfflineContext } from "@/components/offline/offline-provider";
import { IncidentTypeFields } from "@/components/tenant/incident-type-fields";
import { buttonStyles } from "@/components/ui/button-styles";
import { TextArea } from "@/components/ui/field";
import { toIncidentCategory, toIncidentPriority } from "@/lib/domain/incident-followup";

export function OfflineIncidentFormClient({
  tripId,
  tripReference,
  requiresReview,
}: {
  tripId: string;
  tripReference: string;
  /** ADR-077: el mensaje del conductor espera a que operaciones lo publique. */
  requiresReview: boolean;
}) {
  const router = useRouter();
  const { enqueue, sync } = useOfflineContext();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const internalDescription = String(formData.get("internalDescription") ?? "").trim();
        const customerMessage = String(formData.get("customerMessage") ?? "").trim();
        const category = toIncidentCategory(formData.get("category"));
        const priority = toIncidentPriority(formData.get("priority"));
        if (!internalDescription) {
          setFeedback("Describa la incidencia.");
          return;
        }
        startTransition(() => {
          void (async () => {
            try {
              await enqueue(
                {
                  actionType: "trip.incident",
                  tripId,
                  category,
                  priority,
                  internalDescription,
                  customerMessage: customerMessage || undefined,
                },
                { tripReference },
              );
              const outcome = await sync();
              (event.target as HTMLFormElement).reset();
              if (outcome.synced > 0) {
                setFeedback(
                  requiresReview && customerMessage
                    ? "Incidencia registrada. Operaciones revisará el mensaje antes de que el cliente lo vea."
                    : "Incidencia registrada y notificada.",
                );
                router.refresh();
              } else if (!navigator.onLine || outcome.retryable > 0) {
                setFeedback("Incidencia guardada. Se enviará cuando vuelva la conexión.");
              } else {
                setFeedback("Incidencia registrada.");
              }
            } catch {
              setFeedback("No se pudo guardar la incidencia. Reintente.");
            }
          })();
        });
      }}
    >
      <IncidentTypeFields />
      <TextArea label="Descripción interna de incidencia" maxLength={500} name="internalDescription" required />
      <TextArea
        help={requiresReview ? "Operaciones lo revisa antes de que el cliente lo vea en su portal." : "El cliente verá este mensaje en su portal."}
        label={requiresReview ? "Mensaje para el cliente" : "Mensaje visible al cliente"}
        maxLength={500}
        name="customerMessage"
      />
      <button className={buttonStyles({ variant: "accent", size: "lg" })} disabled={isPending} type="submit">
        {isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
        Reportar
      </button>
      {feedback ? (
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {feedback}
        </p>
      ) : null}
    </form>
  );
}
