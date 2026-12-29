import { NextResponse } from "next/server";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { clientIpFrom } from "@/lib/server/http-security";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { audit } from "@/lib/server/audit";
import { toCsv, type CsvColumn } from "@/lib/export/csv";
import {
  containerOperationLabel,
  containerSizeLabel,
  containerStatusLabel,
  containerTypeLabel,
} from "@/lib/ui/containers";
import {
  hazmatClassLabel,
  hazmatComplianceLabel,
  hazmatStatusLabel,
} from "@/lib/ui/hazmat";
import { getTenantProfitability, MAX_DOWNLOAD_LINES } from "@/lib/server/finance-data";
import { resolvePeriod } from "@/lib/finance/period";
import { getBillingBoard, MAX_BILLING_EXPORT } from "@/lib/server/billing-data";
import { itbmsMinor, minorToPlain } from "@/lib/finance/billing";
import { exportAudit, exportBilled, exportContainerCharges, exportIncidents, exportTrips, MAX_EXPORT_ROWS } from "@/lib/server/exports";

/** Tope de filas de un CSV (se arma en memoria): si hay más se rechaza en lugar de entregar una parte (DB-15). */
const tooMany = () =>
  new NextResponse(`Hay más de ${MAX_EXPORT_ROWS} registros y el archivo saldría incompleto. Pida a soporte una extracción completa.`, { status: 422 });

const billingStateLabel = { FACTURADO: "Facturado", POR_FACTURAR: "Por facturar", SIN_TARIFA: "Sin tarifa", CANCELADO: "No se cobra" } as const;

const EXPORTABLE = ["trips", "incidents", "containers", "hazmat", "finance", "billing", "billed", "container-charges", "audit"] as const;
type ExportKind = (typeof EXPORTABLE)[number];

function isExportKind(v: string): v is ExportKind {
  return (EXPORTABLE as readonly string[]).includes(v);
}

/** Los que se arman en `lib/server/exports` (con filtros por periodo en la URL). */
const builders = {
  trips: exportTrips,
  incidents: exportIncidents,
  billed: exportBilled,
  "container-charges": exportContainerCharges,
  audit: exportAudit,
};

/**
 * Exporta datos operativos del tenant como CSV descargable.
 * - Solo roles con vision operativa.
 * - Aislamiento por tenantId (nunca del cliente).
 * - Rate limit para evitar dumps masivos.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenantSlug: string; kind: string }> },
) {
  const { tenantSlug, kind } = await params;

  if (!isExportKind(kind)) {
    return new NextResponse("Tipo de exportación no válido", { status: 404 });
  }

  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");

  // Cada exportación exige además lo mismo que su pantalla (finanzas es sensible).
  const viewForKind = {
    containers: "tenant.containers.view",
    "container-charges": "tenant.containers.view",
    hazmat: "tenant.hazmat.view",
    finance: "tenant.finance.view",
    billing: "tenant.finance.view",
    billed: "tenant.finance.view",
    audit: "tenant.activity.view",
  } as const;
  if (kind in viewForKind && !hasPermission(membership.role, viewForKind[kind as keyof typeof viewForKind])) {
    return new NextResponse("No autorizado", { status: 403 });
  }

  // Modulos opcionales apagados (ADR-039): sus exportaciones tampoco estan disponibles.
  const moduleForKind = {
    containers: "containers",
    "container-charges": "containers",
    hazmat: "hazmat",
    finance: "finance",
    billing: "finance",
    billed: "finance",
  } as const;
  if (kind in moduleForKind && !(await isModuleEnabled(tenant.id, moduleForKind[kind as keyof typeof moduleForKind]))) {
    return new NextResponse("Módulo desactivado", { status: 404 });
  }

  const rate = await enforceRateLimit({
    scope: "export.csv",
    key: `${tenant.id}:${user.id}:${clientIpFrom(request)}`,
    limit: 10,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: ErrorCodes.RATE_LIMITED, message: errorMessages.RATE_LIMITED },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const db = getDb();
  let csv: string;
  let filename: string;
  let filters: Record<string, string> = {};

  if (kind in builders) {
    const query = new URL(request.url).searchParams;
    const outcome = await builders[kind as keyof typeof builders]({ tenant, params: query });
    if ("error" in outcome) return new NextResponse(outcome.error, { status: outcome.status });
    ({ csv, filename, filters } = outcome);
  } else if (kind === "containers") {
    const containers = await db.container.findMany({
      where: { tenantId: tenant.id },
      orderBy: { createdAt: "desc" },
      take: MAX_EXPORT_ROWS + 1,
    });
    if (containers.length > MAX_EXPORT_ROWS) return tooMany();
    const columns: CsvColumn<(typeof containers)[number]>[] = [
      { header: "Referencia", value: (c) => c.reference },
      { header: "Contenedor", value: (c) => c.containerNumber ?? "" },
      { header: "Operación", value: (c) => containerOperationLabel[c.operationType] ?? c.operationType },
      { header: "Tamaño", value: (c) => containerSizeLabel[c.size] ?? c.size },
      { header: "Tipo", value: (c) => containerTypeLabel[c.type] ?? c.type },
      { header: "Estado", value: (c) => containerStatusLabel[c.status] ?? c.status },
      { header: "Naviera", value: (c) => c.shippingLine ?? "" },
      { header: "Terminal", value: (c) => c.terminal ?? "" },
      { header: "Booking", value: (c) => c.booking ?? "" },
      { header: "Días libres demora", value: (c) => String(c.demurrageFreeDays ?? c.freeDays ?? "") },
      { header: "Días libres detención", value: (c) => String(c.detentionFreeDays ?? c.freeDays ?? "") },
      { header: "Disponible", value: (c) => c.availableAt },
      { header: "Gate-out", value: (c) => c.gateOutAt },
      { header: "Devolución límite", value: (c) => c.returnDeadline },
      { header: "Vacío devuelto", value: (c) => c.emptyReturnedAt },
      { header: "Creado", value: (c) => c.createdAt },
    ];
    csv = toCsv(containers, columns);
    filename = `${tenant.slug}-contenedores.csv`;
  } else if (kind === "hazmat") {
    const shipments = await db.hazmatShipment.findMany({
      where: { tenantId: tenant.id },
      orderBy: { createdAt: "desc" },
      take: MAX_EXPORT_ROWS + 1,
    });
    if (shipments.length > MAX_EXPORT_ROWS) return tooMany();
    const columns: CsvColumn<(typeof shipments)[number]>[] = [
      { header: "Referencia", value: (s) => s.reference },
      { header: "Producto", value: (s) => s.productName },
      { header: "ONU", value: (s) => s.unNumber ?? "" },
      { header: "Clase", value: (s) => hazmatClassLabel[s.hazardClass] ?? s.hazardClass },
      { header: "Estado", value: (s) => hazmatStatusLabel[s.status] ?? s.status },
      { header: "Cumplimiento", value: (s) => hazmatComplianceLabel[s.complianceState] ?? s.complianceState },
      { header: "Punto de carga", value: (s) => s.loadPoint ?? "" },
      { header: "Punto de entrega", value: (s) => s.deliveryPoint ?? "" },
      { header: "Conductor", value: (s) => s.driverCode ?? "" },
      { header: "Cisterna", value: (s) => s.tankCode ?? "" },
      { header: "Aprobado", value: (s) => s.approvedAt },
      { header: "Creado", value: (s) => s.createdAt },
    ];
    csv = toCsv(shipments, columns);
    filename = `${tenant.slug}-hazmat.csv`;
  } else if (kind === "finance") {
    // Mismo periodo que la pantalla (solo acota fechas; un valor inválido cae a todo el historial).
    const query = new URL(request.url).searchParams;
    const period = resolvePeriod({ periodo: query.get("periodo"), desde: query.get("desde"), hasta: query.get("hasta") });
    // En una descarga no hay dónde mostrar el aviso: un periodo inválido se rechaza en lugar de entregar todo el historial.
    if (period.error) return new NextResponse(period.error.replace("; se muestra todo el historial.", "."), { status: 400 });
    const { trips, truncated } = await getTenantProfitability(tenant.id, period, { maxLines: MAX_DOWNLOAD_LINES });
    // Cifras parciales no se entregan como completas: un CSV no tiene dónde avisar (ADR-050).
    if (truncated) return new NextResponse("El periodo tiene demasiadas líneas financieras para entregar cifras completas. Acote el periodo (por ejemplo, un mes) e intente de nuevo.", { status: 422 });
    const columns: CsvColumn<(typeof trips)[number]>[] = [
      { header: "Viaje", value: (t) => t.reference },
      { header: "Cliente", value: (t) => t.customerName },
      { header: "Ruta", value: (t) => t.route },
      { header: "Ingresos", value: (t) => t.summary.revenue },
      { header: "Costos", value: (t) => t.summary.cost },
      { header: "Margen", value: (t) => t.summary.margin },
      { header: "Margen %", value: (t) => t.summary.marginPct },
      { header: "Cobro", value: (t) => (t.billing ? billingStateLabel[t.billing] : "Sin cerrar") },
      { header: "Por facturar", value: (t) => t.toBill },
    ];
    csv = toCsv(trips, columns);
    filename = `${tenant.slug}-rentabilidad.csv`;
  } else {
    // Viajes cerrados con tarifa y sin marca de facturado (ADR-042). Referencial: no es una factura.
    const { ready, readyCount } = await getBillingBoard(tenant.id, { pageSize: MAX_BILLING_EXPORT });
    // Cifras parciales no se entregan como completas (ADR-063).
    if (readyCount > ready.length) return new NextResponse(`Hay más de ${MAX_BILLING_EXPORT} viajes por facturar: el archivo saldría incompleto. Marque los ya facturados e intente de nuevo.`, { status: 422 });
    const columns: CsvColumn<(typeof ready)[number]>[] = [
      { header: "Referencia", value: (t) => t.reference },
      { header: "Cierre", value: (t) => t.closedAt },
      { header: "Cliente", value: (t) => t.customerName },
      { header: "Servicio", value: (t) => t.serviceName },
      { header: "Origen", value: (t) => t.origin },
      { header: "Destino", value: (t) => t.destination },
      { header: "Moneda", value: (t) => t.currency },
      { header: "Tarifa base", value: (t) => minorToPlain(t.baseMinor) },
      { header: "Recargos", value: (t) => minorToPlain(t.extrasMinor) },
      { header: "Monto", value: (t) => minorToPlain(t.amountMinor) },
      { header: "ITBMS 7% (referencial)", value: (t) => minorToPlain(itbmsMinor(t.amountMinor)) },
      { header: "Total referencial", value: (t) => minorToPlain(t.totalMinor) },
    ];
    csv = toCsv(ready, columns);
    filename = `${tenant.slug}-listo-para-facturar.csv`;
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "export.csv",
    entity: "Tenant",
    entityId: tenant.id,
    after: { kind, ...(Object.keys(filters).length ? { filters } : {}) },
  });

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
