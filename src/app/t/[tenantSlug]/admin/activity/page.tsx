import { hasPermission } from "@/lib/domain/tenant-permissions";
import { ClipboardList } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Card,
  CardHeader,
  DataTable,
  PageHeader,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { auditActionLabel, auditEntityLabel } from "@/lib/ui/audit-labels";
import { actorRoleLabel, type StatusTone } from "@/lib/ui/status";
import { formatDateShort } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Auditoría", robots: { index: false } };

const actionTone: Record<string, StatusTone> = {
  create: "success",
  update: "info",
  delete: "danger",
  login: "neutral",
  logout: "neutral",
};

function getActionTone(action: string): StatusTone {
  const prefix = action.split(".")[0];
  return actionTone[prefix] ?? "neutral";
}

export default async function TenantActivityPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.activity.view");
  const db = getDb();

  const logs = await db.auditLog.findMany({
    where: { tenantId: tenant.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const actorIds = [...new Set(logs.map((l) => l.actorId).filter(Boolean))] as string[];
  const actors = actorIds.length > 0
    ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true, platformRole: true } })
    : [];
  const actorMap = new Map(actors.map((a) => [a.id, a.name]));
  // El nombre lo cambia cada quien; el correo identifica al autor. El del personal de la plataforma no se publica.
  const actorEmail = new Map(actors.filter((a) => !a.platformRole).map((a) => [a.id, a.email]));

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            {
              label: "Administración",
              // El auditor ve esta pantalla pero no la de administración: sin enlace, para no llevarlo a un rechazo.
              href: hasPermission(membership.role, "tenant.admin.view") ? `/t/${tenantSlug}/admin` : undefined,
            },
            { label: "Auditoría" },
          ]}
          description="Registro de auditoría de acciones en la empresa."
          title="Auditoría"
        />

        <Card>
          <CardHeader
            description={`Últimas ${logs.length} acciones registradas.`}
            icon={<ClipboardList />}
            title="Log de auditoría"
          />
          <div className="mt-4">
            <DataTable caption="Registro de actividad">
              <TableHead>
                <tr>
                  <TableHeaderCell>Acción</TableHeaderCell>
                  <TableHeaderCell>Entidad</TableHeaderCell>
                  <TableHeaderCell>Usuario</TableHeaderCell>
                  <TableHeaderCell>Rol</TableHeaderCell>
                  <TableHeaderCell>Fecha</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {logs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-faint-foreground py-8">
                      No hay actividad registrada.
                    </TableCell>
                  </TableRow>
                ) : (
                  logs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell>
                        <StatusBadge label={auditActionLabel(log.action)} tone={getActionTone(log.action)} />
                      </TableCell>
                      <TableCell className="text-sm">{auditEntityLabel(log.entity)}</TableCell>
                      <TableCell className="font-semibold">
                        {log.actorId ? (actorMap.get(log.actorId) ?? "Desconocido") : "Sistema"}
                        {log.actorId && actorEmail.has(log.actorId) ? (
                          <span className="block break-all text-xs font-normal text-faint-foreground">{actorEmail.get(log.actorId)}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-faint-foreground">{actorRoleLabel(log.actorRole)}</TableCell>
                      <TableCell className="text-xs text-faint-foreground">
                        {formatDateShort(log.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </DataTable>
          </div>
        </Card>
      </div>
    </TenantShell>
  );
}
