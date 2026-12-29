import { isUuid } from "@/lib/ids";
import Link from "next/link";
import {
  Building2,
  Edit,
  KeyRound,
  LifeBuoy,
  MessageSquare,
  Route,
  ShieldCheck,
  Users,
} from "lucide-react";
import { notFound } from "next/navigation";
import { ResetMfaForm } from "@/components/reset-mfa-form";
import { AppShell } from "@/components/shell/app-shell";
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  DataTable,
  MetricCard,
  PageHeader,
  StatusBadge,
  SubmitButton,
  SelectField,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Timeline,
  TimelineItem,
  ConfirmSubmit,
  ActionForm,
  Field,
} from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { OPTIONAL_MODULES, resolveEnabledModules } from "@/lib/modules";
import { resetMfaByPlatformAction } from "@/lib/server/mfa-reset-actions";
import { changeOwnerEmailAction, resendOwnerAccessAction } from "@/lib/server/owner-access-actions";
import { listOwnerAccountActivity } from "@/lib/server/owner-access-review";
import { PLAN_FEATURE_LABEL, PLAN_FEATURES, resolvePlanAccess } from "@/lib/server/plan-features";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";
import { auditActionLabel, auditEntityLabel } from "@/lib/ui/audit-labels";
import {
  subscriptionStatusLabel,
  subscriptionStatusTone,
  tenantRoleLabel,
  tenantStatusLabel,
  tenantStatusTone,
} from "@/lib/ui/status";
import { changeSubscriptionStatusAction, changeTenantStatusAction, changeTenantPlanAction } from "@/lib/server/tenant-actions";
import { formatDate, formatDay } from "@/lib/utils";
import {
  endSupportSessionAction,
  startSupportSessionAction,
} from "@/lib/server/support-actions";
import {
  getActiveSupportSession,
  getTenantSupportHistory,
} from "@/lib/server/support-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Empresa", robots: { index: false } };

// Avisos que llegan en la dirección tras una redirección: solo textos fijos, nunca lo que venga escrito.
const PAGE_NOTICES: Record<string, string> = {
  welcome_email_failed: "La empresa se creó, pero no salió el correo de bienvenida del propietario. Use «Reenviar acceso» cuando el correo funcione.",
  support_session_not_yours: "No se cerró la sesión de soporte: la abrió otra persona. Solo quien la abrió o un super administrador puede cerrarla.",
};

export default async function TenantDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const { tenantId } = await params;
  if (!isUuid(tenantId)) notFound();
  const query = await searchParams;
  const notices = [query.warning, query.error].flatMap((code) => (typeof code === "string" && Object.hasOwn(PAGE_NOTICES, code) ? [PAGE_NOTICES[code]!] : []));
  const db = getDb();

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    include: {
      plan: true,
      branding: true,
      settings: true,
      features: true,
      memberships: { include: { user: { include: { mfaSecret: { select: { verified: true } } } } }, where: { active: true }, orderBy: { createdAt: "desc" } },
      _count: {
        select: {
          trips: true,
          customers: true,
          memberships: true,
          feedback: true,
          drivers: true,
          vehicles: true,
          equipment: true,
          documents: true,
          tenantIntegrations: true,
          auditLogs: true,
        },
      },
    },
  });

  if (!tenant) notFound();

  const [recentAudit, activeSupport, supportHistory, owners] = await Promise.all([
    db.auditLog.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 10 }),
    getActiveSupportSession(tenantId),
    getTenantSupportHistory(tenantId, 8),
    db.tenantMembership.findMany({
      where: { tenantId, role: "TENANT_OWNER", active: true },
      select: { id: true, user: { select: { id: true, name: true, email: true, lastLoginAt: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const isSuperAdmin = user.platformRole === "PLATFORM_SUPER_ADMIN";
  // Lo creado desde cada cuenta de propietario, para revisarlo antes de corregir su correo.
  const ownerActivity = new Map(
    isSuperAdmin ? await Promise.all(owners.map(async (owner) => [owner.id, await listOwnerAccountActivity(tenantId, owner.user.id)] as const)) : [],
  );
  const access = resolvePlanAccess(tenant);
  const enabledModules = new Set(resolveEnabledModules(tenant.features));

  const fmt = (d: Date | null | undefined) =>
    d ? formatDay(d) : "—";

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: "Plataforma", href: "/platform" },
            { label: "Empresas", href: "/platform/tenants" },
            { label: tenant.name },
          ]}
          description={`${tenant.legalName} · /${tenant.slug}`}
          title={tenant.name}
          actions={
            isSuperAdmin ? (
              <Link className={buttonStyles({ variant: "secondary" })} href={`/platform/tenants/${tenantId}/edit`}>
                <Edit aria-hidden className="size-4" />
                Editar
              </Link>
            ) : undefined
          }
        />

        <div className="flex flex-wrap gap-2">
          <StatusBadge label={tenantStatusLabel[tenant.status]} tone={tenantStatusTone[tenant.status]} />
          <Badge tone="neutral">{tenant.plan.name}</Badge>
          <Badge tone={subscriptionStatusTone[tenant.subscriptionStatus]}>{subscriptionStatusLabel[tenant.subscriptionStatus]}</Badge>
          {tenant.isDemo && <Badge tone="info">Demo</Badge>}
        </div>

        {notices.map((text) => (
          <Alert key={text} tone="warning">
            {text}
          </Alert>
        ))}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon={<Users />} label="Usuarios" tone="primary" value={tenant._count.memberships} />
          <MetricCard icon={<Route />} label="Viajes" tone="success" value={tenant._count.trips} />
          <MetricCard icon={<Building2 />} label="Clientes" value={tenant._count.customers} />
          <MetricCard icon={<MessageSquare />} label="Feedback" value={tenant._count.feedback} />
        </div>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <div className="grid gap-6">
            {/* Informacion general */}
            <Card>
              <CardHeader icon={<Building2 />} title="Información general" />
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <DItem label="Contacto" value={tenant.contactName || "—"} />
                <DItem label="Correo contacto" value={tenant.contactEmail || "—"} />
                <DItem label="Teléfono" value={tenant.contactPhone || "—"} />
                <DItem label="RUC / Tax ID" value={tenant.taxId || "—"} />
                <DItem label="Creado" value={fmt(tenant.createdAt)} />
                <DItem label="Activado" value={fmt(tenant.activatedAt)} />
                {tenant.internalNotes && (
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground">Notas internas</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap text-foreground">{tenant.internalNotes}</dd>
                  </div>
                )}
              </dl>
            </Card>

            {/* Usuarios */}
            <Card>
              <CardHeader
                description={tenant.memberships.length === 1 ? "1 miembro activo" : `${tenant.memberships.length} miembros activos`}
                icon={<Users />}
                title="Usuarios de la empresa"
              />
              <div className="mt-4">
                <DataTable caption="Usuarios activos de la empresa">
                  <TableHead>
                    <tr>
                      <TableHeaderCell>Persona</TableHeaderCell>
                      <TableHeaderCell>Rol</TableHeaderCell>
                      <TableHeaderCell>Desde</TableHeaderCell>
                      {isSuperAdmin ? <TableHeaderCell>Verificación en dos pasos</TableHeaderCell> : null}
                    </tr>
                  </TableHead>
                  <TableBody>
                    {tenant.memberships.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell>
                          {m.user.name}
                          <span className="block break-words text-xs text-muted-foreground">{m.user.email}</span>
                        </TableCell>
                        <TableCell>
                          <Badge tone="neutral">{tenantRoleLabel[m.role]}</Badge>
                        </TableCell>
                        <TableCell>{fmt(m.createdAt)}</TableCell>
                        {isSuperAdmin ? (
                          <TableCell>
                            <span className="text-xs text-muted-foreground">{m.user.mfaSecret?.verified ? "Activada" : "Sin activar"}</span>
                            {m.userId !== user.id ? (
                              <ResetMfaForm
                                action={resetMfaByPlatformAction}
                                active={Boolean(m.user.mfaSecret?.verified)}
                                fields={{ email: m.user.email }}
                                name={m.user.name}
                              />
                            ) : null}
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </DataTable>
              </div>
            </Card>

            {/* Modulos habilitados */}
            <Card>
              <CardHeader icon={<ShieldCheck />} title="Módulos y límites del plan" />
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <DItem label="Máx. usuarios" value={String(tenant.plan.maxUsers)} />
                <DItem label="Máx. conductores" value={String(tenant.plan.maxDrivers)} />
                <DItem label="Máx. vehículos" value={String(tenant.plan.maxVehicles)} />
                <DItem label="Máx. clientes" value={String(tenant.plan.maxCustomers)} />
                <DItem label="Máx. documentos" value={String(tenant.plan.maxDocuments)} />
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {PLAN_FEATURES.map((feature) => (
                  <Badge key={feature} tone={access.has(feature) ? "success" : "neutral"}>
                    {PLAN_FEATURE_LABEL[feature]}: {access.has(feature) ? "Sí" : "No"}
                  </Badge>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {OPTIONAL_MODULES.map((module) => (
                  <Badge key={module.key} tone={enabledModules.has(module.key) && !access.excludedModules.includes(module.key) ? "success" : "neutral"}>
                    Módulo {module.label}: {access.excludedModules.includes(module.key) ? "Fuera del plan" : enabledModules.has(module.key) ? "Encendido" : "Apagado"}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>

          <div className="grid gap-6">
            {/* Acciones */}
            {isSuperAdmin && (
              <Card>
                <CardHeader title="Acciones" />
                <div className="mt-4 grid gap-4">
                  {tenant.status === "ACTIVE" && (
                    <ActionForm action={changeTenantStatusAction}>
                      <input name="tenantId" type="hidden" value={tenantId} />
                      <input name="action" type="hidden" value="suspend" />
                      <ConfirmSubmit
                        confirmLabel="Sí, suspender"
                        label="Suspender empresa"
                        message={`¿Suspender ${tenant.name}? Sus usuarios se quedan sin acceso hasta que la reactive.`}
                        triggerVariant="danger"
                      />
                    </ActionForm>
                  )}
                  {tenant.status === "SUSPENDED" && (
                    <ActionForm action={changeTenantStatusAction}>
                      <input name="tenantId" type="hidden" value={tenantId} />
                      <input name="action" type="hidden" value="reactivate" />
                      <SubmitButton variant="accent">Reactivar empresa</SubmitButton>
                    </ActionForm>
                  )}
                  {tenant.status === "ARCHIVED" && (
                    <ActionForm action={changeTenantStatusAction}>
                      <input name="tenantId" type="hidden" value={tenantId} />
                      <input name="action" type="hidden" value="reactivate" />
                      <ConfirmSubmit
                        confirmLabel="Sí, reactivar"
                        label="Reactivar empresa"
                        message={`¿Reactivar ${tenant.name}? Sus usuarios vuelven a tener acceso.`}
                        triggerVariant="primary"
                        variant="primary"
                      />
                    </ActionForm>
                  )}
                  {(tenant.status === "ACTIVE" || tenant.status === "SUSPENDED") && (
                    <ActionForm action={changeTenantStatusAction}>
                      <input name="tenantId" type="hidden" value={tenantId} />
                      <input name="action" type="hidden" value="archive" />
                      <ConfirmSubmit
                        confirmLabel="Sí, archivar"
                        label="Archivar empresa"
                        message={`¿Archivar ${tenant.name}? Sus usuarios se quedan sin acceso.`}
                        triggerVariant="secondary"
                      />
                    </ActionForm>
                  )}

                  <ActionForm action={changeTenantPlanAction} className="grid gap-2">
                    <input name="tenantId" type="hidden" value={tenantId} />
                    {/* `key`: el campo no es controlado; al cambiar el plan debe volver a montarse con el nuevo valor. */}
                    <SelectField defaultValue={tenant.plan.code} key={tenant.plan.code} label="Cambiar plan" name="planCode">
                      <option value="DEMO">Demo</option>
                      <option value="STARTER">Starter</option>
                      <option value="PROFESSIONAL">Professional</option>
                      <option value="ENTERPRISE">Enterprise</option>
                    </SelectField>
                    <SubmitButton variant="secondary">Aplicar plan</SubmitButton>
                    {access.isDemo || access.hasGrants ? (
                      <p className="text-xs text-muted-foreground">
                        {access.isDemo
                          ? "Empresa de demostración: tiene todas las funciones con cualquier plan."
                          : "Esta empresa conserva las funciones que tenía antes de aplicar los planes: un cambio de plan no se las quita."}
                      </p>
                    ) : null}
                  </ActionForm>

                  <ActionForm action={changeSubscriptionStatusAction} className="grid gap-2">
                    <input name="tenantId" type="hidden" value={tenantId} />
                    <SelectField
                      defaultValue={tenant.subscriptionStatus}
                      help="Es un registro comercial: no cambia el acceso de sus usuarios."
                      key={tenant.subscriptionStatus}
                      label="Estado de la suscripción"
                      name="subscriptionStatus"
                    >
                      {Object.entries(subscriptionStatusLabel).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </SelectField>
                    <SubmitButton variant="secondary">Guardar suscripción</SubmitButton>
                  </ActionForm>
                </div>
              </Card>
            )}

            {/* Acceso del propietario */}
            {isSuperAdmin && owners.length > 0 ? (
              <Card>
                <CardHeader
                  description="Para un correo mal escrito o un acceso que no llegó."
                  icon={<KeyRound />}
                  title="Acceso del propietario"
                />
                <ul className="mt-4 grid gap-4">
                  {owners.map((owner) => (
                    <li className="grid gap-2 rounded-lg border border-border p-3" key={owner.id}>
                      <div className="min-w-0 text-sm">
                        <p className="font-semibold text-foreground">{owner.user.name}</p>
                        <p className="break-all text-muted-foreground">{owner.user.email}</p>
                        <p className="text-xs text-muted-foreground">{owner.user.lastLoginAt ? "Ya ha entrado." : "Todavía no ha entrado."}</p>
                      </div>
                      <ActionForm action={resendOwnerAccessAction} className="grid gap-2">
                        <input name="tenantId" type="hidden" value={tenantId} />
                        <input name="membershipId" type="hidden" value={owner.id} />
                        {owner.user.lastLoginAt ? null : (
                          <SubmitButton size="sm" variant="secondary">
                            Reenviar acceso
                          </SubmitButton>
                        )}
                      </ActionForm>
                      <ActionForm action={changeOwnerEmailAction} className="grid gap-2">
                        <input name="tenantId" type="hidden" value={tenantId} />
                        <input name="membershipId" type="hidden" value={owner.id} />
                        {/* El campo va dentro de la confirmación: Intro fuera de ella no puede cambiar el correo. */}
                        <ConfirmSubmit
                          confirmLabel="Sí, cambiar el correo"
                          label="Corregir correo"
                          message="La contraseña, la verificación en dos pasos, las sesiones y las invitaciones sin usar de esta cuenta quedan anuladas, y se envía el acceso a la dirección nueva."
                          size="sm"
                        >
                          {ownerActivity.get(owner.id)?.length ? (
                            <div className="grid gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs" data-testid="owner-activity">
                              <p className="font-semibold text-warning-foreground">
                                Desde esta cuenta se creó lo siguiente. Cambiar el correo no lo borra: revíselo.
                              </p>
                              <ul className="grid max-h-48 gap-1 overflow-y-auto">
                                {ownerActivity.get(owner.id)!.map((item) => (
                                  <li className="break-words text-foreground" key={item.id}>
                                    <span className="font-semibold">{item.label}</span>
                                    {item.detail ? `: ${item.detail}` : ""} <span className="text-muted-foreground">· {formatDate(item.at)}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          <Field autoComplete="off" label="Correo nuevo" name="email" required type="email" />
                        </ConfirmSubmit>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}

            {/* Estadisticas adicionales */}
            <Card>
              <CardHeader title="Recursos" />
              <dl className="mt-4 grid gap-2 text-sm">
                <DItem label="Conductores" value={String(tenant._count.drivers)} />
                <DItem label="Vehículos" value={String(tenant._count.vehicles)} />
                <DItem label="Equipos" value={String(tenant._count.equipment)} />
                <DItem label="Documentos" value={String(tenant._count.documents)} />
                <DItem label="Integraciones" value={String(tenant._count.tenantIntegrations)} />
                <DItem label="Registros de auditoría" value={String(tenant._count.auditLogs)} />
              </dl>
            </Card>

            {/* Modo soporte */}
            <Card>
              <CardHeader icon={<LifeBuoy />} title="Modo soporte" />
              <div className="mt-3">
                {activeSupport ? (
                  <>
                    <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
                      <p className="font-semibold text-warning-foreground">Sesión activa</p>
                      <p className="mt-0.5 text-warning-foreground/90">
                        Motivo: {activeSupport.reason}
                      </p>
                      <p className="mt-0.5 text-xs text-warning-foreground/80">
                        Restan {activeSupport.minutesLeft} min ·{" "}
                        {activeSupport.expiresAt ? formatDate(activeSupport.expiresAt) : "sin expiración"}
                      </p>
                    </div>
                    <ActionForm action={endSupportSessionAction} className="mt-3 grid gap-2">
                      <input name="sessionId" type="hidden" value={activeSupport.id} />
                      <textarea
                        className="min-h-16 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
                        maxLength={500}
                        name="closeNotes"
                        placeholder="Notas de cierre (opcional)…"
                      />
                      <SubmitButton>Cerrar sesión de soporte</SubmitButton>
                    </ActionForm>
                  </>
                ) : (
                  <ActionForm action={startSupportSessionAction} className="grid gap-2.5">
                    <input name="tenantId" type="hidden" value={tenantId} />
                    <textarea
                      className="min-h-16 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
                      maxLength={500}
                      name="reason"
                      placeholder="Motivo de la asistencia (obligatorio, ≥4 caracteres)"
                      required
                    />
                    <SelectField defaultValue="60" label="Duración" name="durationMinutes">
                      <option value="15">15 minutos</option>
                      <option value="30">30 minutos</option>
                      <option value="60">1 hora</option>
                      <option value="120">2 horas</option>
                      <option value="240">4 horas</option>
                    </SelectField>
                    <SubmitButton>Iniciar sesión de soporte</SubmitButton>
                  </ActionForm>
                )}
                {supportHistory.length > 0 ? (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Historial reciente
                    </p>
                    <ul className="mt-2 grid gap-1.5 text-xs text-muted-foreground">
                      {supportHistory.map((h) => (
                        <li className="flex items-start gap-2 border-b border-border pb-1.5" key={h.id}>
                          <span className="tabular-nums">{formatDay(h.startedAt)}</span>
                          <span className="text-foreground">{h.reason}</span>
                          <span className="ml-auto">
                            {h.endedAt ? "cerrada" : h.expiresAt && h.expiresAt < new Date() ? "expirada" : "activa"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </Card>

            {/* Actividad reciente */}
            <Card>
              <CardHeader title="Actividad reciente" />
              <div className="mt-4">
                {recentAudit.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin actividad registrada.</p>
                ) : (
                  <Timeline>
                    {recentAudit.map((log, i) => (
                      <TimelineItem
                        key={log.id}
                        title={auditActionLabel(log.action)}
                        description={auditEntityLabel(log.entity)}
                        meta={formatDate(new Date(log.createdAt))}
                        isLast={i === recentAudit.length - 1}
                      />
                    ))}
                  </Timeline>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function DItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium text-foreground">{value}</dd>
    </div>
  );
}
