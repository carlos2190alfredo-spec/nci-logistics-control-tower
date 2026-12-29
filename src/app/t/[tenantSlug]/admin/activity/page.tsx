import Link from "next/link";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { ClipboardList, Download } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Alert,
  Card,
  CardHeader,
  DataTable,
  PageHeader,
  Pagination,
  StatusBadge,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  buttonStyles,
} from "@/components/ui";
import { PERIOD_KEYS, PERIOD_LABELS } from "@/lib/finance/period";
import { parsePagination } from "@/lib/pagination/parse";
import { auditFilterParams, getAuditFilterOptions, getAuditLogPage, parseAuditFilters } from "@/lib/server/audit-log-data";
import { requireTenantPermission } from "@/lib/server/auth";
import { auditActionLabel, auditEntityLabel } from "@/lib/ui/audit-labels";
import { actorRoleLabel, type StatusTone } from "@/lib/ui/status";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Auditoría", robots: { index: false } };

const control = "min-h-10 w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground";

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
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.activity.view");
  const raw = await searchParams;
  const filters = parseAuditFilters(raw);
  const [{ logs, total, names, emails, page, pageCount, pageSize }, options] = await Promise.all([
    getAuditLogPage(tenant.id, filters, parsePagination(raw).page),
    getAuditFilterOptions(tenant.id),
  ]);

  const base = `/t/${tenantSlug}/admin/activity`;
  const chosen = auditFilterParams(filters);
  const filtered = Object.keys(chosen).length > 0;
  const downloadUrl = `/api/t/${tenantSlug}/export/audit?${new URLSearchParams(chosen)}`;

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid min-w-0 gap-6 [&>*]:min-w-0">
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

        {filters.error ? <Alert tone="warning">{filters.error}</Alert> : null}

        <Card>
          <CardHeader
            description={`${total} acción(es) ${filtered ? "coinciden con los filtros" : "registradas"}.`}
            icon={<ClipboardList />}
            title="Acciones registradas"
          />
          <form action={base} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" key={JSON.stringify(chosen)} method="get">
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Periodo
              <select className={control} defaultValue={filters.period.key} name="periodo">
                {PERIOD_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {PERIOD_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Desde
              <input className={control} defaultValue={filters.period.key === "personalizado" ? (filters.period.fromDay ?? "") : ""} name="desde" type="date" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Hasta
              <input className={control} defaultValue={filters.period.key === "personalizado" ? (filters.period.toDay ?? "") : ""} name="hasta" type="date" />
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Acción
              <select className={control} defaultValue={filters.action ?? ""} name="accion">
                <option value="">Todas</option>
                {options.actions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm text-foreground">
              Persona
              <select className={control} defaultValue={filters.actorId ?? ""} name="persona">
                <option value="">Todas</option>
                {options.actors.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-5">
              <button className={buttonStyles({ variant: "outline", size: "md" })} type="submit">
                Filtrar
              </button>
              {total && !filters.error ? (
                <a className={buttonStyles({ variant: "outline", size: "md" })} download href={downloadUrl}>
                  <Download aria-hidden className="size-4" />
                  Descargar este resultado
                </a>
              ) : null}
              {filtered || filters.error ? (
                <Link className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline" href={base}>
                  Quitar filtros
                </Link>
              ) : null}
            </div>
          </form>
          <div className="mt-4 overflow-x-auto">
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
                      {filtered ? "Ninguna acción coincide con los filtros." : "No hay actividad registrada."}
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
                        {log.actorId ? (names.get(log.actorId) ?? "Desconocido") : "Sistema"}
                        {log.actorId && emails.has(log.actorId) ? (
                          <span className="block break-all text-xs font-normal text-faint-foreground">{emails.get(log.actorId)}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-faint-foreground">{actorRoleLabel(log.actorRole)}</TableCell>
                      <TableCell className="text-xs text-faint-foreground">
                        {formatDate(log.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </DataTable>
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={(target) => `${base}?${new URLSearchParams({ ...chosen, page: String(target) })}`}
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
    </TenantShell>
  );
}
