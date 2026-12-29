import { escapeLikePattern } from "@/lib/server/like";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  DataTable,
  MetricCard,
  PageHeader,
  Pagination,
  SearchToolbar,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";
import { parsePagination, paginatedResult, buildPageUrl } from "@/lib/pagination/parse";
import type { Prisma } from "@/generated/prisma";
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
export const metadata = { title: "Comentarios de empresas", robots: { index: false } };

export default async function PlatformFeedbackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const pg = parsePagination(await searchParams, {
    defaultPageSize: 20,
    filterKeys: ["status", "type"],
  });

  const db = getDb();
  const where: Prisma.TenantFeedbackWhereInput = {};

  if (pg.search) {
    where.OR = [
      { title: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
      { description: { contains: escapeLikePattern(pg.search), mode: "insensitive" } },
      { tenant: { name: { contains: escapeLikePattern(pg.search), mode: "insensitive" } } },
    ];
  }
  // Un valor inventado en la dirección se ignora (antes rompía la página).
  if (pg.filters.status && isFeedbackStatus(pg.filters.status)) {
    where.status = pg.filters.status;
  }
  if (pg.filters.type && isFeedbackType(pg.filters.type)) {
    where.type = pg.filters.type;
  }

  const [feedback, total, byStatus] = await Promise.all([
    db.tenantFeedback.findMany({
      where,
      include: {
        tenant: { select: { name: true, slug: true } },
        user: { select: { name: true } },
        _count: { select: { comments: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: pg.skip,
      take: pg.take,
    }),
    db.tenantFeedback.count({ where }),
    db.tenantFeedback.groupBy({ by: ["status"], _count: true }),
  ]);
  // Las tarjetas resumen todos los comentarios, sin filtros: así suman entre sí.
  const summary = summarizeFeedback(byStatus);

  const result = paginatedResult(feedback, total, pg);
  const basePath = "/platform/feedback";

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: "Plataforma", href: "/platform" }, { label: "Feedback" }]}
          description={`${total} reporte(s) de feedback.`}
          title="Feedback de empresas"
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon={<MessageSquare />} label="Total feedback" value={summary.total} />
          <MetricCard icon={<MessageSquare />} label="Abiertos" tone="warning" value={summary.open} />
          <MetricCard icon={<MessageSquare />} label="Resueltos" tone="success" value={summary.resolved} />
          <MetricCard icon={<MessageSquare />} label="No se arreglarán" value={summary.declined} />
        </div>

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
          placeholder="Buscar por título, descripción o empresa..."
        />

        <Card>
          <CardHeader
            description="Reportes de feedback de las empresas."
            icon={<MessageSquare />}
            title="Feedback"
          />
          <div className="mt-4">
            <DataTable caption="Feedback de empresas">
              <TableHead>
                <tr>
                  <TableHeaderCell>Empresa</TableHeaderCell>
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
                    <TableCell colSpan={8} className="text-center text-faint-foreground py-8">
                      No hay feedback registrado aún.
                    </TableCell>
                  </TableRow>
                ) : (
                  feedback.map((f) => {
                    const typeBadge = feedbackTypeBadge(f.type);
                    const statusBd = feedbackStatusBadge(f.status);
                    return (
                      <TableRow key={f.id}>
                        <TableCell>
                          <p className="font-semibold text-foreground">{f.tenant.name}</p>
                        </TableCell>
                        <TableCell><StatusBadge label={typeBadge.label} tone={typeBadge.tone} /></TableCell>
                        <TableCell>
                          <Link className="font-semibold text-primary hover:text-primary-hover line-clamp-1" href={`${basePath}/${f.id}`}>
                            {f.title}
                          </Link>
                        </TableCell>
                        <TableCell><StatusBadge label={statusBd.label} tone={statusBd.tone} /></TableCell>
                        <TableCell>{feedbackPriorityBadge(f.priority).label}</TableCell>
                        <TableCell>{f.user.name}</TableCell>
                        <TableCell className="text-sm" numeric>{f._count.comments}</TableCell>
                        <TableCell className="text-xs text-faint-foreground">{formatDay(f.createdAt)}</TableCell>
                      </TableRow>
                    );
                  })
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
    </AppShell>
  );
}
