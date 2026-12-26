import { LocateFixed } from "lucide-react";
import { AutoRefresh } from "@/components/operations/auto-refresh";
import { AppShell } from "@/components/shell/app-shell";
import { Alert, Card, Collapsible, EmptyState, PageHeader, StatusBadge } from "@/components/ui";
import {
  formatPositionAge,
  LIVE_LOCATION_RETENTION_DAYS,
  LIVE_LOCATION_STALE_AFTER_MS,
} from "@/lib/domain/live-location";
import { requireTenantPermission } from "@/lib/server/auth";
import { getLiveBoard, LIVE_TRAIL_POINTS, type LiveBoardPoint, type LiveBoardRow } from "@/lib/server/live-location";
import { isModuleNotInPlan, requireModuleEnabled } from "@/lib/server/modules";
import { PlanNotIncludedScreen } from "@/components/tenant/plan-not-included";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel, tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Ubicación en vivo" };
export const dynamic = "force-dynamic";

const coordinates = (point: LiveBoardPoint) =>
  `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}${point.accuracyM !== null ? ` (±${Math.round(point.accuracyM)} m)` : ""}`;

/** OpenStreetMap: sin clave ni costo. Al abrirlo, ese punto se envía a su servidor (lo dice el consentimiento). */
const mapUrl = (point: LiveBoardPoint) =>
  `https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=16/${point.latitude}/${point.longitude}`;

function TripLocationCard({ row, now }: { row: LiveBoardRow; now: Date }) {
  const last = row.last;
  const stale = last ? now.getTime() - last.capturedAt.getTime() > LIVE_LOCATION_STALE_AFTER_MS : false;
  return (
    <Card data-testid={`live-trip-${row.tripId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-mono text-base font-bold text-foreground">{row.reference}</h2>
        <StatusBadge label={tripStatusLabel[row.status]} tone={tripStatusTone[row.status]} />
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{row.driverName}</p>
      {last ? (
        <div className="mt-3 grid gap-1">
          <p className="text-sm font-semibold text-foreground">
            {row.active ? "Última posición" : "Última posición del recorrido"}: {formatPositionAge(last.capturedAt, now)}
            {row.active && stale ? " · desactualizada" : ""}
          </p>
          <p className="font-mono text-xs text-muted-foreground">{coordinates(last)}</p>
          <p className="text-xs text-muted-foreground">
            {formatDate(last.capturedAt)} · {last.source === "DEVICE" ? "Traccar Client" : "Pantalla del conductor"}
          </p>
          <a
            className="inline-flex min-h-10 items-center text-sm font-semibold text-foreground underline"
            href={mapUrl(last)}
            rel="noreferrer noopener"
            target="_blank"
          >
            Ver en OpenStreetMap
          </a>
          <Collapsible summary={`Recorrido reciente (${row.trail.length})`}>
            <ul className="grid gap-1.5">
              {row.trail.map((point) => (
                <li className="flex flex-wrap items-baseline justify-between gap-2 text-xs" key={point.id}>
                  <time className="text-muted-foreground" dateTime={point.capturedAt.toISOString()}>
                    {formatDate(point.capturedAt)}
                  </time>
                  <span className="font-mono text-foreground">{coordinates(point)}</span>
                </li>
              ))}
            </ul>
          </Collapsible>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Sin posición reciente.</p>
      )}
    </Card>
  );
}

export default async function LiveLocationPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { tenant, user, membership } = await requireTenantPermission(tenantSlug, "tenant.livePosition.view");
  if (await isModuleNotInPlan(tenant.id, "live_position")) {
    return <PlanNotIncludedScreen role={membership.role} tenant={tenant} title="Ubicación en vivo" userName={user.name} />;
  }
  await requireModuleEnabled(tenant.id, "live_position");

  const now = new Date();
  const rows = await getLiveBoard(tenant.id, now);
  const active = rows.filter((row) => row.active);
  const finished = rows.filter((row) => !row.active);

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <AutoRefresh intervalMs={30_000} />
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: tenant.name, href: `/t/${tenantSlug}` }, { label: "Ubicación en vivo" }]}
          description="Solo viajes en curso de conductores que aceptaron compartir. La pantalla se actualiza cada 30 segundos."
          title="Ubicación en vivo"
        />
        <Alert tone="info">
          Dato personal: úselo solo para operar el viaje. Cada punto se borra a los {LIVE_LOCATION_RETENTION_DAYS} días y el
          cliente nunca lo ve. El recorrido muestra como máximo los últimos {LIVE_TRAIL_POINTS} puntos.
        </Alert>
        {active.length ? (
          <div className="grid gap-3 md:grid-cols-2" data-testid="live-active">
            {active.map((row) => (
              <TripLocationCard key={row.tripId} now={now} row={row} />
            ))}
          </div>
        ) : (
          <EmptyState description="Ningún viaje está en camino en este momento." icon={<LocateFixed />} title="Sin viajes en curso" />
        )}
        {finished.length ? (
          <section className="grid gap-3" data-testid="live-finished">
            <h2 className="text-base font-semibold text-foreground">Viajes terminados que aún conservan recorrido</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {finished.map((row) => (
                <TripLocationCard key={row.tripId} now={now} row={row} />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
