import Link from "next/link";
import { ArrowLeft, Bell, CheckCheck } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { DriverShell } from "@/components/shell/driver-shell";
import { ActionForm, Card, EmptyState, PageHeader, SubmitButton } from "@/components/ui";
import { isTenantPath } from "@/lib/domain/notice-links";
import { requireTenantAccess, requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { markAllNoticesReadAction, openNoticeAction } from "@/lib/server/notice-actions";
import { countUnreadNotices, listUserNotices, NOTICES_LIMIT } from "@/lib/server/user-notices";
import { tenantRoleLabel } from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { cn, formatDate } from "@/lib/utils";

export const metadata = { title: "Avisos" };

export const dynamic = "force-dynamic";

/** Bandeja de avisos de cada persona: solo los suyos y solo de la empresa de la ruta. */
export default async function NoticesPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { user, tenant } = await requireTenantAccess(tenantSlug);
  const membership = await getDb().tenantMembership.findFirst({
    where: { tenantId: tenant.id, userId: user.id, active: true },
    select: { role: true },
  });
  // Al equipo se le exige lo mismo que en sus demás pantallas (p. ej. el segundo factor).
  if (membership) await requireTenantRole(tenantSlug, [membership.role]);

  const [notices, unread] = await Promise.all([listUserNotices(tenant.id, user.id), countUnreadNotices(tenant.id, user.id)]);
  const home = !membership ? `/t/${tenantSlug}/portal` : membership.role === "DRIVER" ? `/t/${tenantSlug}/driver` : `/t/${tenantSlug}`;

  const content = (
    <div className="anim-page grid gap-6">
      <PageHeader
        actions={
          unread ? (
            <ActionForm action={markAllNoticesReadAction.bind(null, tenantSlug)}>
              <SubmitButton size="sm" variant="secondary">
                <CheckCheck aria-hidden className="size-4" />
                Marcar todo como leído
              </SubmitButton>
            </ActionForm>
          ) : null
        }
        description={unread ? `${unread} sin leer.` : "No tiene avisos sin leer."}
        title="Avisos"
      />
      <Link className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-primary hover:underline" href={home}>
        <ArrowLeft aria-hidden className="size-4" />
        Volver al inicio
      </Link>
      {notices.length ? (
        <Card>
          <ul className="grid gap-2" data-testid="notice-list">
            {notices.map((notice) => {
              const link = isTenantPath(notice.href, tenant.slug);
              return (
                <li
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3",
                    notice.readAt ? "border-border bg-surface" : "border-primary/40 bg-primary-soft",
                  )}
                  key={notice.id}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <p className={cn("break-words text-sm text-foreground", notice.readAt ? "font-medium" : "font-bold")}>
                      {notice.readAt ? null : <span className="sr-only">Sin leer. </span>}
                      {notice.title}
                    </p>
                    {notice.body ? <p className="mt-0.5 break-words text-sm text-muted-foreground">{notice.body}</p> : null}
                    <p className="mt-1 text-xs text-faint-foreground">{formatDate(notice.createdAt)}</p>
                  </div>
                  {link || !notice.readAt ? (
                    <ActionForm action={openNoticeAction.bind(null, tenantSlug)}>
                      <input name="noticeId" type="hidden" value={notice.id} />
                      <SubmitButton size="sm" variant="outline">
                        {link ? "Abrir" : "Marcar como leído"}
                        <span className="sr-only">: {notice.title}</span>
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {notices.length === NOTICES_LIMIT ? (
            <p className="mt-3 text-xs text-muted-foreground">Se muestran los {NOTICES_LIMIT} primeros.</p>
          ) : null}
        </Card>
      ) : (
        <EmptyState description="Aquí aparecen las novedades que le tocan." icon={<Bell />} title="Todavía no tiene avisos" />
      )}
    </div>
  );

  if (membership?.role === "DRIVER") {
    return (
      <DriverShell tenantName={tenant.name} title="Avisos" user={{ name: user.name }}>
        {content}
      </DriverShell>
    );
  }
  return (
    <AppShell
      brandContext={membership ? "Centro de control" : "Portal del cliente"}
      brandName={tenant.name}
      navGroups={membership ? getTenantNavGroups(tenantSlug, membership.role) : []}
      user={{ name: user.name, role: membership ? tenantRoleLabel[membership.role] : "Cliente" }}
    >
      {content}
    </AppShell>
  );
}
