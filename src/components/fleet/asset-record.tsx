import Link from "next/link";
import { FileText, Route, Wrench } from "lucide-react";
import { Card, CardHeader, StatusBadge } from "@/components/ui";
import { formatMinor } from "@/lib/finance/billing";
import { RECORD_LIMIT, type getAssetDocuments, type getAssetOrders, type getAssetTrips } from "@/lib/server/fleet-record-data";
import { complianceStatusLabel, complianceStatusTone } from "@/lib/ui/compliance";
import { maintenanceStatusLabel, maintenanceStatusTone, maintenanceTypeLabel } from "@/lib/ui/maintenance";
import { tripStatusLabel, tripStatusTone } from "@/lib/ui/status";
import { formatCalendarDate, formatDay, formatEventDay } from "@/lib/utils";

type Documents = Awaited<ReturnType<typeof getAssetDocuments>>;
type Orders = Awaited<ReturnType<typeof getAssetOrders>>;
type Trips = Awaited<ReturnType<typeof getAssetTrips>>;

/**
 * Documentos, órdenes y viajes de un vehículo o equipo. Un bloque en `null` no se muestra: la persona no puede verlo o
 * la empresa no usa esa sección.
 */
export function AssetRecord({
  tenantSlug,
  assetCode,
  documents,
  orders,
  trips,
  replaced,
}: {
  tenantSlug: string;
  assetCode: string;
  documents: Documents | null;
  orders: Orders | null;
  trips: Trips | null;
  /** ¿El viaje ya no lleva esta unidad? */
  replaced: (trip: Trips[number]) => boolean;
}) {
  const query = encodeURIComponent(assetCode);
  return (
    <>
      {documents ? (
        <Card data-testid="asset-documents">
          <CardHeader
            actions={<SectionLink href={`/t/${tenantSlug}/compliance?q=${query}`}>Ver en Cumplimiento</SectionLink>}
            icon={<FileText />}
            title="Documentos"
          />
          <Rows empty="Sin documentos registrados." total={documents.length}>
            {documents.slice(0, RECORD_LIMIT).map((document) => (
              <Row key={document.id} badge={<StatusBadge label={complianceStatusLabel[document.effectiveStatus]} tone={complianceStatusTone[document.effectiveStatus]} />}>
                <span className="font-medium text-foreground">{document.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {document.documentType}
                  {document.number ? ` · ${document.number}` : ""}
                  {document.expiresAt ? ` · Vence ${formatEventDay(document.expiresAt)}` : " · Sin vencimiento"}
                </span>
                {document.fileAttachmentId ? (
                  <a
                    aria-label={`Ver foto de ${document.name}`}
                    className="text-xs font-semibold text-primary hover:underline"
                    href={`/api/t/${tenantSlug}/compliance/${document.id}/photo`}
                    rel="noreferrer"
                    target="_blank"
                  >
                    Ver foto
                  </a>
                ) : null}
              </Row>
            ))}
          </Rows>
        </Card>
      ) : null}

      {orders ? (
        <Card data-testid="asset-orders">
          <CardHeader
            actions={<SectionLink href={`/t/${tenantSlug}/maintenance?q=${query}`}>Ver en Mantenimiento</SectionLink>}
            icon={<Wrench />}
            title="Órdenes de mantenimiento"
          />
          <Rows empty="Sin órdenes de mantenimiento." total={orders.length}>
            {orders.slice(0, RECORD_LIMIT).map((order) => (
              <Row key={order.id} badge={<StatusBadge label={maintenanceStatusLabel[order.status]} tone={maintenanceStatusTone[order.status]} />}>
                <span className="font-medium text-foreground">{maintenanceTypeLabel[order.type]} · {order.description}</span>
                <span className="block text-xs text-muted-foreground">
                  {order.completedAt
                    ? `Cerrada ${formatDay(order.completedAt)}`
                    : order.scheduledAt
                      ? `Programada ${formatCalendarDate(order.scheduledAt)}`
                      : `Registrada ${formatDay(order.createdAt)}`}
                  {order.provider ? ` · ${order.provider}` : ""}
                  {order.cost === null ? "" : ` · ${formatMinor(Math.round(Number(order.cost.toString()) * 100))} USD`}
                </span>
              </Row>
            ))}
          </Rows>
        </Card>
      ) : null}

      {trips ? (
        <Card data-testid="asset-trips">
          <CardHeader icon={<Route />} title="Viajes" />
          <Rows empty="Todavía no tiene viajes." total={trips.length}>
            {trips.slice(0, RECORD_LIMIT).map((trip) => (
              <Row key={trip.id} badge={<StatusBadge label={tripStatusLabel[trip.status]} tone={tripStatusTone[trip.status]} />}>
                <Link className="font-medium text-primary hover:underline" href={`/t/${tenantSlug}/trips/${trip.id}`}>
                  {trip.reference}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {formatDay(trip.scheduledAt)} · {trip.origin} → {trip.destination}
                  {replaced(trip) ? " · Después cambió de unidad" : ""}
                </span>
              </Row>
            ))}
          </Rows>
        </Card>
      ) : null}
    </>
  );
}

function SectionLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link className="text-sm font-semibold text-primary hover:underline" href={href}>
      {children}
    </Link>
  );
}

function Rows({ children, empty, total }: { children: React.ReactNode; empty: string; total: number }) {
  if (total === 0) return <p className="mt-3 text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <ul className="mt-4 grid gap-2">{children}</ul>
      {total > RECORD_LIMIT ? <p className="mt-2 text-xs text-muted-foreground">Se muestran los primeros {RECORD_LIMIT}.</p> : null}
    </>
  );
}

function Row({ children, badge }: { children: React.ReactNode; badge: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <span className="min-w-0 flex-1 break-words">{children}</span>
      {badge}
    </li>
  );
}
