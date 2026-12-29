import { escapeLikePattern } from "@/lib/server/like";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Card,
  CardHeader,
  DataTable,
  Field,
  MetricCard,
  PageHeader,
  Pagination,
  SearchToolbar,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { parsePagination, paginatedResult, buildPageUrl } from "@/lib/pagination/parse";
import type { Prisma } from "@/generated/prisma";
import { submitFeedbackAction } from "@/lib/server/feedback-actions";
import {
  FEEDBACK_STATUSES,
  FEEDBACK_TYPES,
  feedbackPriorityBadge,
  feedbackStatusBadge,
  feedbackTypeBadge,
  isFeedbackStatus,
  isFeedbackType,
  summarizeFeedback,
} from "@/lib/ui/feedback";
import { formatDay } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Comentarios", robots: { index: false } };

export default async function TenantFeedbackPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.feedback.view");
  const pg = parsePagination(await searchParams, {
    defaultPageSize: 20,
    filterKeys: ["status", "type"],
  });

  const db = getDb();
  const baseWhere: Prisma.TenantFeedbackWhereInput = { tenantId: tenant.id };

  if (pg.search) {
    baseWhere.OR = [
      { title: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
      { description: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
    ];
  }
  if (pg.filters.status && isFeedbackStatus(pg.filters.status)) {
    baseWhere.status = pg.filters.status;
  }
  if (pg.filters.type && isFeedbackType(pg.filters.type)) {
    baseWhere.type = pg.filters.type;
  }

  const [feedback, total, byStatus] = await Promise.all([
    db.tenantFeedback.findMany({
      where: baseWhere,
      include: {
        user: { select: { name: true } },
        _count: { select: { comments: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: pg.skip,
      take: pg.take,
    }),
    db.tenantFeedback.count({ where: baseWhere }),
    db.tenantFeedback.groupBy({ by: ["status"], where: { tenantId: tenant.id }, _count: true }),
  ]);
  // Las tarjetas resumen todos los comentarios de la empresa, sin filtros: así suman entre sí.
  const summary = summarizeFeedback(byStatus);

  const result = paginatedResult(feedback, total, pg);
  const basePath = `/t/${tenantSlug}/admin/feedback`;

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Feedback" },
          ]}
          description={`${summary.total} reporte(s) de feedback. ${summary.open} abierto(s).`}
          title="Feedback"
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon={<MessageSquare />} label="Total" value={summary.total} />
          <MetricCard icon={<MessageSquare />} label="Abiertos" tone="warning" value={summary.open} />
          <MetricCard icon={<MessageSquare />} label="Resueltos" tone="success" value={summary.resolved} />
          <MetricCard icon={<MessageSquare />} label="No se arreglarán" value={summary.declined} />
        </div>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)]">
          <div className="grid gap-4">
            <SearchToolbar
              filters={[
                {
                  key: "status",
                  label: "Estado",
                  options: FEEDBACK_STATUSES.map(({ value, label }) => ({ value, label })),
                },
                {
                  key: "type",
                  label: "Tipo",
                  options: FEEDBACK_TYPES.map(({ value, label }) => ({ value, label })),
                },
              ]}
              placeholder="Buscar por título..."
            />

            <Card>
              <CardHeader description="Feedback enviado desde esta empresa." icon={<MessageSquare />} title="Historial" />
              <div className="mt-4">
                <DataTable caption="Feedback de la empresa">
                  <TableHead>
                    <tr>
                      <TableHeaderCell>Tipo</TableHeaderCell>
                      <TableHeaderCell>Título</TableHeaderCell>
                      <TableHeaderCell>Estado</TableHeaderCell>
                      <TableHeaderCell>Prioridad</TableHeaderCell>
                      <TableHeaderCell>Reportado por</TableHeaderCell>
                      <TableHeaderCell>Comentarios</TableHeaderCell>
                      <TableHeaderCell>Fecha</TableHeaderCell>
                    </tr>
                  </TableHead>
                  <TableBody>
                    {feedback.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-faint-foreground py-8">
                          No hay feedback enviado aún.
                        </TableCell>
                      </TableRow>
                    ) : (
                      feedback.map((f) => (
                        <TableRow key={f.id}>
                          <TableCell>
                            <StatusBadge label={feedbackTypeBadge(f.type).label} tone="neutral" />
                          </TableCell>
                          <TableCell>
                            <Link className="font-semibold text-primary hover:text-primary-hover line-clamp-1" href={`${basePath}/${f.id}`}>
                              {f.title}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <StatusBadge label={feedbackStatusBadge(f.status).label} tone={feedbackStatusBadge(f.status).tone} />
                          </TableCell>
                          <TableCell>{feedbackPriorityBadge(f.priority).label}</TableCell>
                          <TableCell>{f.user.name}</TableCell>
                          <TableCell className="text-sm" numeric>{f._count.comments}</TableCell>
                          <TableCell className="text-xs text-faint-foreground">
                            {formatDay(f.createdAt)}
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

          <Card>
            <CardHeader description="Envíe un nuevo reporte a la plataforma." icon={<MessageSquare />} title="Nuevo feedback" />
            <ServerForm action={submitFeedbackAction.bind(null, tenantSlug)} className="mt-4 grid gap-3.5">
              <SelectField label="Tipo" name="type">
                {FEEDBACK_TYPES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </SelectField>
              <Field label="Título" maxLength={200} name="title" placeholder="Resumen breve del reporte" />
              <TextArea label="Descripción" maxLength={2000} name="description" placeholder="Detalle el problema o la sugerencia..." required />
              <SubmitButton>Enviar feedback</SubmitButton>
            </ServerForm>
          </Card>
        </div>
      </div>
    </TenantShell>
  );
}
