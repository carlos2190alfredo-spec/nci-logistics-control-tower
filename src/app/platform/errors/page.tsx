import { AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  ActionForm,
  Card,
  CardHeader,
  DataTable,
  MetricCard,
  PageHeader,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { acknowledgeAlertAction, closeAlertAction } from "@/lib/server/alert-actions";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";
import { alertSeverityLabel, alertSeverityTone, jobLabel } from "@/lib/ui/status";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Errores", robots: { index: false } };

export default async function PlatformErrorsPage() {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const db = getDb();
  const alerts = await db.operationalAlert.findMany({
    orderBy: { lastSeenAt: "desc" },
    take: 50,
  });

  const active = await db.operationalAlert.count({ where: { status: "ACTIVE" } });
  const resolved = await db.operationalAlert.count({ where: { status: "RESOLVED" } });
  const acknowledged = await db.operationalAlert.count({ where: { status: "ACKNOWLEDGED" } });

  const failedJobs = await db.jobRun.findMany({
    where: { status: { in: ["FAILED", "PARTIAL"] } },
    orderBy: { startedAt: "desc" },
    take: 20,
  });

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: "Plataforma", href: "/platform" }, { label: "Errores" }]}
          description="Alertas operativas y errores recientes del sistema."
          title="Errores y Alertas"
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard icon={<AlertTriangle />} label="Alertas activas" tone="danger" value={active} />
          <MetricCard icon={<AlertTriangle />} label="Reconocidas" value={acknowledged} />
          <MetricCard icon={<AlertTriangle />} label="Resueltas" tone="success" value={resolved} />
        </div>

        <Card>
          <CardHeader
            description="Últimas 50 alertas operativas. «Reconocer» deja constancia de que alguien se ocupa; «Cerrar» la da por resuelta."
            icon={<AlertTriangle />}
            title="Alertas"
          />
          <div className="mt-4">
            <DataTable caption="Alertas operativas">
              <TableHead>
                <tr>
                  <TableHeaderCell>Severidad</TableHeaderCell>
                  <TableHeaderCell>Fuente</TableHeaderCell>
                  <TableHeaderCell>Título</TableHeaderCell>
                  <TableHeaderCell>Estado</TableHeaderCell>
                  <TableHeaderCell className="text-right">Ocurrencias</TableHeaderCell>
                  <TableHeaderCell>Última vez</TableHeaderCell>
                  <TableHeaderCell>Acciones</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {alerts.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-faint-foreground py-8">
                      No hay alertas registradas.
                    </TableCell>
                  </TableRow>
                ) : (
                  alerts.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <StatusBadge label={alertSeverityLabel[a.severity] ?? a.severity} tone={alertSeverityTone[a.severity] ?? "neutral"} />
                      </TableCell>
                      <TableCell>{a.source}</TableCell>
                      <TableCell><span className="line-clamp-1">{a.title}</span></TableCell>
                      <TableCell>
                        <StatusBadge
                          label={a.status === "ACTIVE" ? "Activa" : a.status === "RESOLVED" ? "Resuelta" : "Reconocida"}
                          tone={a.status === "ACTIVE" ? "danger" : a.status === "RESOLVED" ? "success" : "warning"}
                        />
                      </TableCell>
                      <TableCell className="text-right" numeric>{a.occurrenceCount}</TableCell>
                      <TableCell className="text-xs text-faint-foreground">
                        {formatDate(a.lastSeenAt)}
                      </TableCell>
                      <TableCell>
                        {a.status === "RESOLVED" ? null : (
                          <div className="flex flex-wrap gap-2">
                            {a.status === "ACTIVE" ? (
                              <ActionForm action={acknowledgeAlertAction}>
                                <input name="alertId" type="hidden" value={a.id} />
                                <SubmitButton size="sm" variant="outline">
                                  Reconocer
                                  <span className="sr-only">: {a.title}</span>
                                </SubmitButton>
                              </ActionForm>
                            ) : null}
                            <ActionForm action={closeAlertAction}>
                              <input name="alertId" type="hidden" value={a.id} />
                              <SubmitButton size="sm" variant="secondary">
                                Cerrar
                                <span className="sr-only">: {a.title}</span>
                              </SubmitButton>
                            </ActionForm>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </DataTable>
          </div>
        </Card>

        {failedJobs.length > 0 && (
          <Card>
            <CardHeader description="Tareas programadas que fallaron o quedaron a medias." icon={<AlertTriangle />} title="Tareas con fallos" />
            <div className="mt-4">
              <DataTable caption="Tareas con fallos">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Tarea</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                    <TableHeaderCell>Error</TableHeaderCell>
                    <TableHeaderCell>Duración</TableHeaderCell>
                    <TableHeaderCell>Fecha</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {failedJobs.map((j) => (
                    <TableRow key={j.id}>
                      <TableCell className="font-semibold">{jobLabel(j.jobName)}</TableCell>
                      <TableCell>
                        <StatusBadge label={j.status === "FAILED" ? "Falló" : "Incompleta"} tone={j.status === "FAILED" ? "danger" : "warning"} />
                      </TableCell>
                      <TableCell><span className="line-clamp-1 text-xs">{j.safeErrorMessage ?? "—"}</span></TableCell>
                      <TableCell>{j.durationMs ? `${j.durationMs}ms` : "—"}</TableCell>
                      <TableCell className="text-xs text-faint-foreground">
                        {formatDate(j.startedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            </div>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
