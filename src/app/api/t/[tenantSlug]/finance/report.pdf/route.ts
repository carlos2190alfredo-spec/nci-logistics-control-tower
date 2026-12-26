import { NextResponse } from "next/server";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleEnabled } from "@/lib/server/modules";
import { hasPlanFeature, planFeatureMessage } from "@/lib/server/plan-features";
import { getDb } from "@/lib/server/db";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { clientIpFrom } from "@/lib/server/http-security";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { audit } from "@/lib/server/audit";
import { getTenantProfitability, MAX_DOWNLOAD_LINES } from "@/lib/server/finance-data";
import { generateFinancePdf } from "@/lib/server/finance-pdf";
import { resolvePeriod, type PeriodInput } from "@/lib/finance/period";

/**
 * PDF financiero: totales + rentabilidad por viaje/cliente/ruta/conductor/
 * equipo. Datos comerciales sensibles → restringido a OWNER/ADMIN.
 * Determinista; la IA no participa.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenantSlug: string }> },
) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.finance.view");
  if (!(await hasPlanFeature(tenant.id, "reports"))) return new NextResponse(planFeatureMessage("reports"), { status: 403 });
  if (!(await isModuleEnabled(tenant.id, "finance"))) return new NextResponse(null, { status: 404 });

  const rate = await enforceRateLimit({
    scope: "finance.pdf",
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

  // El periodo solo acota fechas; el tenant sale de la ruta y la sesión. Un valor inválido cae a todo el historial.
  const query = new URL(request.url).searchParams;
  const periodInput: PeriodInput = { periodo: query.get("periodo"), desde: query.get("desde"), hasta: query.get("hasta") };
  const period = resolvePeriod(periodInput);
  // En una descarga no hay dónde mostrar el aviso: un periodo inválido se rechaza en lugar de entregar todo el historial.
  if (period.error) return new NextResponse(period.error.replace("; se muestra todo el historial.", "."), { status: 400 });

  const db = getDb();
  const [{ total, toBill, trips, byClient, byRoute, byDriver, byVehicle, byEquipment, truncated }, tenantWithBranding] = await Promise.all([
    getTenantProfitability(tenant.id, period, { maxLines: MAX_DOWNLOAD_LINES }),
    db.tenant.findUniqueOrThrow({ where: { id: tenant.id }, include: { branding: true } }),
  ]);

  // Cifras parciales no se entregan como completas: un PDF no tiene dónde avisar (ADR-050).
  if (truncated) return new NextResponse("El periodo tiene demasiadas líneas financieras para entregar cifras completas. Acote el periodo (por ejemplo, un mes) e intente de nuevo.", { status: 422 });

  const pdf = await generateFinancePdf({
    tenant: tenantWithBranding,
    total,
    toBill,
    trips,
    byClient,
    byRoute,
    byDriver,
    byVehicle,
    byEquipment,
    periodLabel: period.label,
    generatedAt: new Date(),
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "finance.report.pdf",
    entity: "Tenant",
    entityId: tenant.id,
    after: { revenue: total.revenue, cost: total.cost, margin: total.margin, trips: trips.length, period: period.label },
  });

  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${tenant.slug}-rentabilidad.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
