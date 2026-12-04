import { headers } from "next/headers";
import { CheckCircle2, MapPin, Truck } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { hashToken } from "@/lib/server/crypto";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getPublicTracking } from "@/lib/server/tracking-data";
import { formatDate } from "@/lib/utils";

/**
 * Seguimiento público para el cliente final (ADR-043). SIN sesión: el token de la URL es la única credencial.
 * Muestra lo mínimo (empresa, referencia, ruta, estado, hora estimada y línea de tiempo con estado y hora).
 * Nunca muestra conductor, placa, notas, motivos internos ni posiciones.
 * Cualquier fallo (token inexistente, vencido, revocado, módulo apagado) responde el mismo mensaje.
 */

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Seguimiento de envío",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer" as const,
};

const VIEW_LIMIT_PER_MINUTE = 60;

async function clientKey(): Promise<string> {
  const list = await headers();
  const forwarded = list.get("x-forwarded-for")?.split(",")[0]?.trim();
  return hashToken(forwarded || list.get("x-real-ip") || "unknown").slice(0, 32);
}

export default async function TrackingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const limited = await enforceRateLimit({
    scope: "tracking.view",
    key: await clientKey(),
    limit: VIEW_LIMIT_PER_MINUTE,
    windowSeconds: 60,
  });
  const tracking = limited.allowed ? await getPublicTracking(token) : null;

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-10">
      <div className="anim-page w-full max-w-lg">
        {!limited.allowed ? (
          <Alert tone="warning" title="Demasiadas consultas">
            Espere un minuto y vuelva a abrir el enlace.
          </Alert>
        ) : !tracking ? (
          <Alert tone="danger" title="Enlace no válido o vencido">
            Este enlace de seguimiento no está disponible. Pida uno nuevo a la empresa de transporte.
          </Alert>
        ) : (
          <div className="rounded-2xl border border-border bg-surface p-7 shadow-md">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-faint-foreground">{tracking.tenantName}</p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">Envío {tracking.reference}</h1>

            <div
              className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-muted p-4"
              data-testid="tracking-status"
            >
              <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                {tracking.isFinal ? <CheckCircle2 className="size-5" /> : <Truck className="size-5" />}
              </span>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Estado actual</p>
                <p className="text-lg font-semibold text-foreground">{tracking.statusLabel}</p>
              </div>
            </div>

            <dl className="mt-5 grid gap-3 text-sm">
              <div className="flex items-start gap-2">
                <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div>
                  <dt className="sr-only">Ruta</dt>
                  <dd className="text-foreground">
                    {tracking.origin} <span aria-hidden>→</span> {tracking.destination}
                  </dd>
                </div>
              </div>
              {tracking.eta && !tracking.isFinal && !tracking.isCancelled ? (
                <div>
                  <dt className="text-xs text-muted-foreground">Llegada estimada</dt>
                  <dd className="font-medium text-foreground">{formatDate(tracking.eta)}</dd>
                </div>
              ) : null}
            </dl>

            {tracking.timeline.length ? (
              <section aria-labelledby="historial" className="mt-6">
                <h2 className="text-sm font-semibold text-foreground" id="historial">
                  Historial
                </h2>
                <ol className="mt-3 grid gap-2">
                  {tracking.timeline.map((entry, index) => (
                    <li className="flex items-baseline justify-between gap-3 text-sm" key={`${entry.label}-${index}`}>
                      <span className="text-foreground">{entry.label}</span>
                      <time className="shrink-0 text-xs text-muted-foreground" dateTime={entry.at.toISOString()}>
                        {formatDate(entry.at)}
                      </time>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
          </div>
        )}
        <p className="mt-4 text-center text-xs text-muted-foreground">Seguimiento de envíos · NCI Logistics Control Tower</p>
      </div>
    </main>
  );
}
