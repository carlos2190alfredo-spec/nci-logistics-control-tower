import { escapeLikePattern } from "@/lib/server/like";
import { Brain, Sparkles } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Card,
  CardHeader,
  DataTable,
  MetricCard,
  PageHeader,
  Pagination,
  SearchToolbar,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  ActionForm,
} from "@/components/ui";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { parsePagination, paginatedResult, buildPageUrl } from "@/lib/pagination/parse";
import {
  changeRecommendationStatusAction,
  generateRecommendationsAction,
  setExternalAiConsentAction,
  toggleAiSettingAction,
} from "@/lib/server/ai-actions";
import {
  EXTERNAL_AI_PROVIDER,
  EXTERNAL_AI_PROVIDER_COUNTRY,
  isExternalAiAllowed,
  readExternalAiConsent,
} from "@/lib/ai/external-consent";
import { incidentPriorityLabel, type StatusTone } from "@/lib/ui/status";
import type { Prisma } from "@/generated/prisma";
import { AiRecommendationStatus, AiRecommendationType } from "@/generated/prisma";
import { formatDay } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recomendaciones", robots: { index: false } };

const typeLabel: Record<string, string> = {
  OPTIMIZATION: "Optimización",
  ALERT: "Alerta",
  INSIGHT: "Análisis",
  SUGGESTION: "Sugerencia",
};

const typeTone: Record<string, StatusTone> = {
  OPTIMIZATION: "info",
  ALERT: "danger",
  INSIGHT: "neutral",
  SUGGESTION: "success",
};

const priorityTone: Record<string, StatusTone> = {
  HIGH: "danger",
  MEDIUM: "warning",
  LOW: "neutral",
};

const statusLabel: Record<string, string> = {
  PENDING: "Pendiente",
  VIEWED: "Visto",
  ACTED: "Actuado",
  DISMISSED: "Descartado",
};

export default async function TenantRecommendationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.recommendations.view");
  const pg = parsePagination(await searchParams, {
    defaultPageSize: 20,
    filterKeys: ["status", "type"],
  });

  const db = getDb();
  const baseWhere: Prisma.AiRecommendationWhereInput = { tenantId: tenant.id };

  if (pg.search) {
    baseWhere.OR = [
      { title: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
      { description: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
    ];
  }
  if (pg.filters.status) {
    baseWhere.status = pg.filters.status as AiRecommendationStatus;
  }
  if (pg.filters.type) {
    baseWhere.type = pg.filters.type as AiRecommendationType;
  }

  const [recommendations, total, pending, acted, aiSetting] = await Promise.all([
    db.aiRecommendation.findMany({
      where: baseWhere,
      orderBy: { createdAt: "desc" },
      skip: pg.skip,
      take: pg.take,
    }),
    db.aiRecommendation.count({ where: baseWhere }),
    db.aiRecommendation.count({ where: { tenantId: tenant.id, status: "PENDING" } }),
    db.aiRecommendation.count({ where: { tenantId: tenant.id, status: "ACTED" } }),
    db.tenantAiSetting.findUnique({ where: { tenantId: tenant.id } }),
  ]);

  const result = paginatedResult(recommendations, total, pg);
  const basePath = `/t/${tenantSlug}/admin/recommendations`;
  const aiEnabled = aiSetting?.enabled ?? false;
  const externalConsent = readExternalAiConsent(aiSetting?.config);
  const isOwner = hasPermission(membership.role, "tenant.ai.externalConsent");
  const canManageAi = hasPermission(membership.role, "tenant.ai.manage");

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Recomendaciones" },
          ]}
          description="Recomendaciones generadas por el motor de reglas deterministas."
          title="Recomendaciones IA"
        />

        <div className="grid gap-4 sm:grid-cols-4">
          <MetricCard icon={<Brain />} label="Total" value={total} />
          <MetricCard
            icon={<Brain />}
            label="Pendientes"
            tone={pending > 0 ? "warning" : "success"}
            value={pending}
          />
          <MetricCard icon={<Brain />} label="Actuadas" tone="success" value={acted} />
          <MetricCard
            icon={<Sparkles />}
            label="Motor IA"
            tone={aiEnabled ? "success" : "warning"}
            value={aiEnabled ? "Activo" : "Inactivo"}
          />
        </div>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)]">
          <div className="grid gap-4">
            <SearchToolbar
              filters={[
                {
                  key: "status",
                  label: "Estado",
                  options: [
                    { value: "PENDING", label: "Pendiente" },
                    { value: "VIEWED", label: "Visto" },
                    { value: "ACTED", label: "Actuado" },
                    { value: "DISMISSED", label: "Descartado" },
                  ],
                },
                {
                  key: "type",
                  label: "Tipo",
                  options: [
                    { value: "OPTIMIZATION", label: "Optimización" },
                    { value: "ALERT", label: "Alerta" },
                    { value: "INSIGHT", label: "Análisis" },
                    { value: "SUGGESTION", label: "Sugerencia" },
                  ],
                },
              ]}
              placeholder="Buscar recomendaciones..."
            />

            <Card>
              <CardHeader
                description="Recomendaciones del motor IA basado en reglas."
                icon={<Brain />}
                title="Historial"
              />
              <div className="mt-4">
                <DataTable caption="Recomendaciones IA">
                  <TableHead>
                    <tr>
                      <TableHeaderCell>Tipo</TableHeaderCell>
                      <TableHeaderCell>Prioridad</TableHeaderCell>
                      <TableHeaderCell>Título</TableHeaderCell>
                      <TableHeaderCell>Estado</TableHeaderCell>
                      <TableHeaderCell>Fecha</TableHeaderCell>
                      <TableHeaderCell><span className="sr-only">Acciones</span></TableHeaderCell>
                    </tr>
                  </TableHead>
                  <TableBody>
                    {recommendations.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center text-faint-foreground py-8">
                          No hay recomendaciones generadas aún.
                        </TableCell>
                      </TableRow>
                    ) : (
                      recommendations.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell>
                            <StatusBadge
                              label={typeLabel[r.type] ?? r.type}
                              tone={typeTone[r.type] ?? "neutral"}
                            />
                          </TableCell>
                          <TableCell>
                            <StatusBadge
                              label={incidentPriorityLabel[r.priority]}
                              tone={priorityTone[r.priority] ?? "neutral"}
                            />
                          </TableCell>
                          <TableCell>
                            <p className="line-clamp-1 font-semibold text-foreground">{r.title}</p>
                            <p className="line-clamp-1 text-xs text-faint-foreground">{r.description}</p>
                          </TableCell>
                          <TableCell>
                            <StatusBadge
                              label={statusLabel[r.status] ?? r.status}
                              tone={r.status === "ACTED" ? "success" : r.status === "PENDING" ? "warning" : "neutral"}
                            />
                          </TableCell>
                          <TableCell className="text-xs text-faint-foreground">
                            {formatDay(r.createdAt)}
                          </TableCell>
                          <TableCell>
                            {r.status === "PENDING" && (
                              <div className="flex gap-1">
                                <ActionForm action={changeRecommendationStatusAction}>
                                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                                  <input type="hidden" name="recommendationId" value={r.id} />
                                  <input type="hidden" name="status" value="ACTED" />
                                  <SubmitButton className="min-h-0 rounded-md px-1.5 py-0.5 text-success hover:bg-transparent hover:text-success/80" size="sm" variant="ghost">
                                    Actuar
                                  </SubmitButton>
                                </ActionForm>
                                <ActionForm action={changeRecommendationStatusAction}>
                                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                                  <input type="hidden" name="recommendationId" value={r.id} />
                                  <input type="hidden" name="status" value="DISMISSED" />
                                  <SubmitButton className="min-h-0 rounded-md px-1.5 py-0.5 text-faint-foreground hover:bg-transparent" size="sm" variant="ghost">
                                    Descartar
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
              <div className="mt-4">
                <Pagination
                  buildUrl={(p) => buildPageUrl(basePath, pg, p)}
                  hasNext={result.hasNext}
                  hasPrev={result.hasPrev}
                  page={result.page}
                  pageSize={result.pageSize}
                  total={result.total}
                  totalPages={result.totalPages}
                />
              </div>
            </Card>
          </div>

          <div className="grid gap-4">
            <Card>
              <CardHeader description="Configura el motor de recomendaciones." icon={<Sparkles />} title="Motor IA" />
              <div className="mt-4 grid gap-3">
                <p className="text-sm text-faint-foreground">
                  El motor IA analiza la operación de la empresa con reglas calculadas en este sistema para generar
                  recomendaciones, alertas y sugerencias. Activarlo NO envía datos a ningún tercero: el envío a un
                  proveedor de IA externo es un permiso aparte, más abajo.
                </p>
                {canManageAi ? (
                  <ServerForm action={toggleAiSettingAction} className="mt-2 grid gap-3">
                    <input type="hidden" name="tenantSlug" value={tenantSlug} />
                    <SubmitButton>
                      {aiEnabled ? "Desactivar motor IA" : "Activar motor IA"}
                    </SubmitButton>
                  </ServerForm>
                ) : (
                  <p className="text-xs text-faint-foreground">Lo activa o desactiva un propietario o administrador.</p>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader
                description="Permiso aparte para enviar datos a un tercero."
                icon={<Brain />}
                title="IA de un proveedor externo"
              />
              <div className="mt-4 grid gap-3">
                <p className="text-sm text-faint-foreground">
                  El copiloto de operaciones puede usar un modelo de {EXTERNAL_AI_PROVIDER} (empresa con sede en{" "}
                  {EXTERNAL_AI_PROVIDER_COUNTRY}). Para escribir un resumen se le enviarían solo totales y categorías de
                  viajes, incidencias y comentarios, con los conductores como «Conductor 1», «Conductor 2». No se envían
                  nombres, direcciones, teléfonos, correos ni texto escrito por personas. Sin este permiso el copiloto
                  trabaja solo con las reglas locales.
                </p>
                {externalConsent ? (
                  <>
                    <StatusBadge label="Permiso concedido" tone="warning" />
                    <p className="text-xs text-faint-foreground">
                      Concedido el {formatDay(new Date(externalConsent.grantedAt))}. Solo el propietario puede retirarlo.
                    </p>
                    {isOwner ? (
                      <ServerForm action={setExternalAiConsentAction}>
                        <input type="hidden" name="tenantSlug" value={tenantSlug} />
                        <input type="hidden" name="grant" value="no" />
                        <SubmitButton>Retirar el permiso</SubmitButton>
                      </ServerForm>
                    ) : null}
                  </>
                ) : !isExternalAiAllowed() ? (
                  <>
                    <StatusBadge label="No disponible todavía" tone="neutral" />
                    <p className="text-xs text-faint-foreground">
                      Pendiente de revisión legal. Mientras tanto no se envía ningún dato a terceros.
                    </p>
                  </>
                ) : isOwner ? (
                  <ServerForm action={setExternalAiConsentAction} className="grid gap-3" resetOnSuccess={false}>
                    <input type="hidden" name="tenantSlug" value={tenantSlug} />
                    <input type="hidden" name="grant" value="yes" />
                    <label className="flex items-start gap-2 text-sm">
                      <input className="mt-1" name="understood" required type="checkbox" />
                      <span>
                        Entiendo que se enviarán esos datos a {EXTERNAL_AI_PROVIDER} y autorizo a mi empresa a hacerlo.
                      </span>
                    </label>
                    <SubmitButton>Conceder el permiso</SubmitButton>
                  </ServerForm>
                ) : (
                  <>
                    <StatusBadge label="Sin permiso" tone="neutral" />
                    <p className="text-xs text-faint-foreground">Solo el propietario puede concederlo.</p>
                  </>
                )}
              </div>
            </Card>

            {aiEnabled && canManageAi && (
              <Card>
                <CardHeader description="Ejecutar análisis manual." icon={<Brain />} title="Generar recomendaciones" />
                <div className="mt-4 grid gap-3">
                  <p className="text-sm text-faint-foreground">
                    Ejecuta el motor de reglas para analizar la operación actual y generar
                    nuevas recomendaciones.
                  </p>
                  <form action={generateRecommendationsAction}>
                    <input type="hidden" name="tenantSlug" value={tenantSlug} />
                    <SubmitButton>Generar ahora</SubmitButton>
                  </form>
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>
    </TenantShell>
  );
}
