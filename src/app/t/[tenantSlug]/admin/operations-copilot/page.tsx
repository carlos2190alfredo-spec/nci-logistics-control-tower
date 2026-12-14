import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle,
  Clock,
  MessageSquare,
  RefreshCcw,
  Shield,
  Truck,
  Zap,
} from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  EmptyState,
  MetricCard,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import Link from "next/link";
import { CopilotTool } from "@/components/admin/copilot-tool";
import { isExternalAiAllowed } from "@/lib/ai/external-consent";
import { getTenantAdminNavGroups } from "@/lib/ui/tenant-admin-nav";
import { requireTenantRole } from "@/lib/server/auth";
import { tenantRoleLabel } from "@/lib/ui/status";
import { getCopilotStatusAction } from "@/lib/server/copilot-actions";
import { formatDateShort } from "@/lib/utils";
import {
  generateOperationsSummaryAction,
  summarizeFeedbackAction,
  summarizeIncidentsAction,
} from "@/lib/server/copilot-actions";

export const metadata = { title: "Copiloto IA" };

export default async function OperationsCopilotPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER",
    "TENANT_ADMIN",
    "OPERATIONS_MANAGER",
  ]);

  const status = await getCopilotStatusAction(tenantSlug);
  const navGroups = getTenantAdminNavGroups(tenantSlug);

  return (
    <AppShell
      brandContext="Administración"
      brandName={tenant.name}
      navGroups={navGroups}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name },
            { label: "Administración" },
            { label: "Copiloto IA" },
          ]}
          description="Asistente operativo con análisis inteligente. Las sugerencias son informativas — las decisiones son suyas."
          title="Copiloto IA"
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            icon={<Zap />}
            label="Proveedor"
            tone={status.aiEnabled ? "success" : "warning"}
            value={
              !status.aiEnabled ? "Apagado" : status.health.provider === "deepseek" ? "DeepSeek" : "Reglas locales"
            }
          />
          <MetricCard
            icon={<Activity />}
            label="Solicitudes hoy"
            tone="default"
            value={status.usage?.requestCount ?? 0}
          />
          <MetricCard
            icon={<CheckCircle />}
            label="Exitosas"
            tone="success"
            value={status.usage?.successCount ?? 0}
          />
          <MetricCard
            icon={<Shield />}
            label="Bloqueadas"
            tone={
              (status.usage?.blockedCount ?? 0) > 0 ? "danger" : "default"
            }
            value={status.usage?.blockedCount ?? 0}
          />
        </div>

        <Card>
          <CardHeader
            description={
              status.health.provider === "deepseek"
                ? `Modelo externo: ${status.health.model}`
                : "Los resúmenes se calculan en este sistema, sin enviar datos a nadie"
            }
            icon={<Bot />}
            title="Cómo se generan"
          />
          <div className="mt-4 flex flex-wrap gap-2">
            <StatusBadge
              label={status.aiEnabled ? "IA activada" : "IA desactivada"}
              tone={status.aiEnabled ? "success" : "neutral"}
            />
            <StatusBadge
              label={isExternalAiAllowed() ? "IA externa disponible" : "IA externa apagada: falta revisión legal"}
              tone="neutral"
            />
            <StatusBadge
              label={`Respaldos locales hoy: ${status.usage?.fallbackCount ?? 0}`}
              tone={(status.usage?.fallbackCount ?? 0) > 0 ? "warning" : "neutral"}
            />
          </div>
        </Card>

        {status.aiEnabled ? (
          <div className="grid items-start gap-4 md:grid-cols-3">
            <Card>
              <CardHeader description="Estado operativo de hoy." icon={<Truck />} title="Resumen operativo" />
              <CopilotTool action={generateOperationsSummaryAction} tenantSlug={tenantSlug}>
                <RefreshCcw className="mr-2 h-4 w-4" />
                Generar resumen
              </CopilotTool>
            </Card>

            {membership.role !== "OPERATIONS_MANAGER" ? (
              <Card>
                <CardHeader description="Comentarios de los últimos 30 días." icon={<MessageSquare />} title="Resumen de comentarios" />
                <CopilotTool action={summarizeFeedbackAction} tenantSlug={tenantSlug}>
                  <RefreshCcw className="mr-2 h-4 w-4" />
                  Resumir comentarios
                </CopilotTool>
              </Card>
            ) : null}

            <Card>
              <CardHeader description="Incidencias de los últimos 30 días." icon={<AlertTriangle />} title="Resumen de incidencias" />
              <CopilotTool action={summarizeIncidentsAction} tenantSlug={tenantSlug}>
                <RefreshCcw className="mr-2 h-4 w-4" />
                Resumir incidencias
              </CopilotTool>
            </Card>
          </div>
        ) : (
          <Card>
            <CardHeader description="Sin el motor IA no se generan resúmenes." icon={<Bot />} title="El motor IA está apagado" />
            <Link className="mt-3 inline-block text-sm font-semibold text-primary" href={`/t/${tenantSlug}/admin/recommendations`}>
              Activarlo en Recomendaciones
            </Link>
          </Card>
        )}

        <Card>
          <CardHeader
            description="Historial de invocaciones recientes del copiloto."
            icon={<Clock />}
            title="Invocaciones recientes"
          />
          <div className="mt-4 grid gap-2">
            {status.recentInvocations.length > 0 ? (
              status.recentInvocations.map((inv) => (
                <div
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-sunken/50 px-4 py-2.5 text-sm"
                  key={inv.id}
                >
                  <div className="flex items-center gap-3">
                    <StatusBadge
                      label={inv.status === "SUCCESS" ? "OK" : inv.status === "BLOCKED" ? "Bloqueada" : "Respaldo"}
                      tone={inv.status === "SUCCESS" ? "success" : inv.status === "BLOCKED" ? "danger" : "warning"}
                    />
                    <span className="text-foreground">{purposeLabel(inv.purpose)}</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>{inv.provider}</span>
                    <span className="tabular-nums">{inv.durationMs}ms</span>
                    <span>{formatDate(inv.createdAt)}</span>
                  </div>
                </div>
              ))
            ) : (
              <EmptyState
                compact
                description="Las invocaciones del copiloto aparecerán aquí."
                icon={<Bot />}
                title="Sin invocaciones"
              />
            )}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}

function purposeLabel(purpose: string): string {
  const labels: Record<string, string> = {
    operations_summary: "Resumen operativo",
    trip_risk: "Riesgo de viaje",
    driver_recommendation_explanation: "Explicación de recomendación",
    feedback_summary: "Resumen de feedback",
    incident_summary: "Resumen de incidencias",
    alert_explanation: "Explicación de alerta",
    daily_digest: "Resumen diario",
  };
  return labels[purpose] ?? purpose;
}

function formatDate(date: Date): string {
  return formatDateShort(date);
}
