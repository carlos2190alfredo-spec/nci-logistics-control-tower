"use client";

import { useState } from "react";
import type { TenantRole, TripStatus } from "@/generated/prisma";
import { EvidenceForm } from "@/components/offline/evidence-form";
import { useOfflineContext } from "@/components/offline/offline-provider";
import { Alert } from "@/components/ui";
import { EVIDENCE_SUBMITTABLE_STATUSES } from "@/lib/domain/state-machine";
import { projectTripStatus } from "@/lib/offline/queue-order";

/**
 * La entrega dentro de la tarjeta del viaje. Cuenta los pasos guardados en el teléfono (ADR-093): sin señal, el
 * formulario aparece en cuanto el conductor marca que está entregando. Si ya hay una entrega guardada, no se ofrece
 * otra.
 */
export function DeliverySection({
  tripId,
  tripReference,
  serverStatus,
  role,
  renderedAt,
  proofWaiting,
  proofRejected,
  rejectionReason,
  rejectedFileIds,
  ownerKey,
}: {
  tripId: string;
  tripReference: string;
  serverStatus: TripStatus;
  role: TenantRole;
  /** Cuándo leyó el servidor los datos de esta pantalla. */
  renderedAt: string;
  proofWaiting: boolean;
  proofRejected: boolean;
  rejectionReason?: string | null;
  rejectedFileIds: string[];
  ownerKey: string;
}) {
  const { records, deliveries } = useOfflineContext();
  const queued = deliveries.find((delivery) => delivery.tripId === tripId && delivery.status === "PENDING");
  const needsAction = queued?.errorCode === "PHOTOS_FAILED" || queued?.errorCode === "SESSION_EXPIRED";
  const [waited, setWaited] = useState<string | null>(null);
  if (queued && queued.idempotencyKey !== waited) setWaited(queued.idempotencyKey);
  // La que esperaba fue rechazada: el formulario empieza de cero, sin el aviso de que «se enviará sola».
  const refused = deliveries.some((delivery) => delivery.idempotencyKey === waited && delivery.status === "REJECTED");
  const status = projectTripStatus(serverStatus, tripId, records, role, renderedAt);
  const offered = EVIDENCE_SUBMITTABLE_STATUSES.includes(status) && !proofWaiting;

  return (
    <>
      {queued ? (
        <Alert className="mt-4" tone="info" title="Entrega guardada en este teléfono">
          {needsAction ? "Todavía no sale: falta algo de su parte." : "Se enviará sola."} No la registre de nuevo; el detalle está
          arriba, en «Entregas en este teléfono».
        </Alert>
      ) : null}
      {/* Se oculta sin desmontarlo: un envío en curso no pierde su respuesta ni lo escrito. */}
      {offered ? (
        <div hidden={Boolean(queued)}>
          <EvidenceForm
            key={refused ? waited : "capture"}
            ownerKey={ownerKey}
            proofRejected={proofRejected}
            rejectedFileIds={rejectedFileIds}
            rejectionReason={rejectionReason}
            tripId={tripId}
            tripReference={tripReference}
          />
        </div>
      ) : null}
    </>
  );
}
