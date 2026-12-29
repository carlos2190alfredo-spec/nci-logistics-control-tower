"use client";

import { useState } from "react";
import { PackageCheck } from "lucide-react";
import { useOfflineContext } from "@/components/offline/offline-provider";
import { useOnline } from "@/components/offline/use-online";
import type { StoredDelivery } from "@/lib/offline/delivery-store";
import { cn } from "@/lib/utils";

const button =
  "inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-60";

const when = (value: number) =>
  new Date(value).toLocaleString("es-PA", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const TITLE: Record<StoredDelivery["status"], string> = {
  PENDING: "Guardada, sin enviar",
  REJECTED: "No se aceptó",
  EXPIRED: "Se borró sin enviarse",
  REMOVED: "Se borró sin enviarse",
};

function DeliveryItem({ delivery }: { delivery: StoredDelivery }) {
  const { retryDelivery, discardDelivery } = useOfflineContext();
  const online = useOnline();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  const data = delivery.data;
  const notice = delivery.status === "EXPIRED" || delivery.status === "REMOVED";
  const bad = delivery.status !== "PENDING" || delivery.errorCode === "PHOTOS_FAILED";

  return (
    <li
      className={cn("rounded-lg border p-3", bad ? "border-danger/25 bg-danger-soft" : "border-primary/25 bg-primary-soft")}
      data-testid={`delivery-${delivery.tripId}`}
    >
      <p className="text-sm font-bold text-foreground">
        {delivery.tripReference} · {TITLE[delivery.status]}
      </p>
      <p className="text-xs tabular-nums text-muted-foreground">Capturada el {when(delivery.capturedAt)}</p>
      {data ? (
        <p className="mt-1 break-words text-sm text-foreground">
          Recibió: <span className="font-semibold">{data.receiverName}</span> · con firma{data.file ? " y archivo" : ""}
        </p>
      ) : null}
      <p className="mt-1 text-sm text-foreground" role={bad ? "alert" : "status"}>
        {delivery.status === "EXPIRED"
          ? "Pasaron 7 días sin enviarse y la firma se borró del teléfono. Avise a operaciones."
          : delivery.status === "REMOVED"
            ? "Otra persona entró en este teléfono y la firma se borró. Avise a operaciones o registre la entrega de nuevo."
            : (delivery.message ?? "Se enviará sola cuando vuelva la señal.")}
      </p>
      {delivery.errorCode === "SESSION_EXPIRED" ? (
        <a className="text-sm font-semibold text-primary underline" href="/login">
          Iniciar sesión para enviar
        </a>
      ) : null}

      {confirming ? (
        <div className="mt-2 grid gap-2">
          <p className="text-sm font-semibold text-foreground">Se perderán la firma y lo escrito. ¿Descartar la entrega?</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy} onClick={run(() => discardDelivery(delivery))} type="button">
              Sí, descartar
            </button>
            <button className={button} disabled={busy} onClick={() => setConfirming(false)} type="button">
              No, conservar
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          {notice ? (
            <button className={button} disabled={busy} onClick={run(() => discardDelivery(delivery))} type="button">
              Entendido
            </button>
          ) : (
            <>
              <button className={button} disabled={busy || !online} onClick={run(() => retryDelivery(delivery))} type="button">
                {delivery.status === "REJECTED" ? "Volver a intentar" : "Enviar ahora"}
              </button>
              {delivery.errorCode === "PHOTOS_FAILED" ? (
                <button
                  className={button}
                  disabled={busy || !online}
                  onClick={run(() => retryDelivery(delivery, { skipFailedPhotos: true }))}
                  type="button"
                >
                  Enviar sin esas fotos
                </button>
              ) : null}
              <button className={button} disabled={busy} onClick={() => setConfirming(true)} type="button">
                Descartar
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Las entregas que el teléfono guarda (ADR-093). Va fuera de las tarjetas porque un viaje cancelado o reasignado
 * desaparece de la lista y su entrega rechazada se tiene que seguir viendo.
 */
export function PendingDeliveriesPanel() {
  const { deliveries } = useOfflineContext();
  if (!deliveries.length) return null;
  return (
    <section aria-label="Entregas en este teléfono" className="grid gap-2 rounded-xl border border-border bg-surface p-3 shadow-xs">
      <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
        <PackageCheck aria-hidden className="size-4" />
        Entregas en este teléfono
      </h3>
      <ul className="grid gap-2">
        {deliveries.map((delivery) => (
          <DeliveryItem delivery={delivery} key={delivery.id} />
        ))}
      </ul>
    </section>
  );
}
