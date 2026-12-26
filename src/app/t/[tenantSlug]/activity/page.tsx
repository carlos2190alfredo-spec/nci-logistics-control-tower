import { Bell } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { Card, CardHeader, EmptyState, PageHeader, Pagination } from "@/components/ui";
import { ActivityItem } from "@/components/tenant/activity-item";
import { requireTenantPermission } from "@/lib/server/auth";
import { parsePagination } from "@/lib/pagination/parse";
import { getTenantNotificationsPage } from "@/lib/server/tenant-dashboard-data";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";

export const metadata = { title: "Actividad" };

export const dynamic = "force-dynamic";

export default async function TenantActivityPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");
  const { notifications, total, page, pageCount, pageSize } = await getTenantNotificationsPage(
    { tenantId: tenant.id, role: membership.role },
    parsePagination(await searchParams).page,
  );

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Actividad" },
          ]}
          description={
            total === 0
              ? "Aún no se han emitido notificaciones."
              : `${total} notificación(es).`
          }
          title="Actividad reciente"
        />

        <Card>
          <CardHeader
            description="Notificaciones emitidas por la plataforma (portal, correo y WhatsApp simulado, que no envía mensajes)."
            icon={<Bell />}
            title="Historial de notificaciones"
          />
          <div className="mt-4 grid gap-1">
            {notifications.length ? (
              notifications.map((n) => <ActivityItem key={n.id} notification={n} />)
            ) : (
              <EmptyState icon={<Bell />} title="Sin actividad reciente" />
            )}
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={(target) => `/t/${tenantSlug}/activity?page=${target}`}
              hasNext={page < pageCount}
              hasPrev={page > 1}
              page={page}
              pageSize={pageSize}
              total={total}
              totalPages={pageCount}
            />
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
