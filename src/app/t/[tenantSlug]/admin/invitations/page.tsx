import { RoleOptions, ROLE_HELP } from "@/components/tenant/role-options";
import { redirect } from "next/navigation";
import { Mail } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  ActionForm,
  Alert,
  Card,
  CardHeader,
  ConfirmSubmit,
  DataTable,
  Field,
  PageHeader,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import type { ActionResult } from "@/lib/server/action-result";
import { requireTenantPermission } from "@/lib/server/auth";
import { createInvitation, listPendingInvitations, resendInvitation, revokeInvitation } from "@/lib/server/invitation-actions";
import { formatDay } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invitaciones", robots: { index: false } };

const roleLabel: Record<string, string> = {
  TENANT_ADMIN: "Administrador",
  OPERATIONS_MANAGER: "Gerente operaciones",
  DISPATCHER: "Despachador",
  SAFETY_MANAGER: "Gerente seguridad",
  DRIVER: "Conductor",
};

/** Avisos del resultado de enviar una invitacion (codigos fijos, no texto reflejado). */
const NOTICES: Record<string, { tone: "success" | "warning" | "danger"; text: string }> = {
  sent: { tone: "success", text: "Invitación enviada." },
  resent: { tone: "success", text: "Invitación reenviada. El enlace anterior ya no sirve." },
  resend_failed: { tone: "warning", text: "No se pudo enviar el correo. El enlace anterior sigue sirviendo hasta que venza." },
  revoked: { tone: "success", text: "Invitación anulada. El cupo del plan quedó libre." },
  not_found: { tone: "danger", text: "Invitación no encontrada, vencida o ya utilizada." },
  mail_failed: {
    tone: "warning",
    text: "No se pudo enviar el correo de invitación. Revise la configuración de correo y vuelva a enviarla.",
  },
  role_not_allowed: { tone: "danger", text: "Rol no permitido para invitación." },
  invalid_email: { tone: "danger", text: "Correo inválido." },
  already_member: { tone: "danger", text: "El usuario ya es miembro de esta empresa." },
  already_pending: { tone: "danger", text: "Ya existe una invitación pendiente para este correo." },
  rate_limited: { tone: "danger", text: "Se alcanzó el límite de correos de alta por hora. Intente de nuevo más tarde." },
  plan_limit: {
    tone: "danger",
    text: "Su plan no admite más usuarios (las invitaciones pendientes también ocupan cupo). Desactive un usuario o solicite ampliar el plan a NCI Automation.",
  },
};

export default async function TenantInvitationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { tenantSlug } = await params;
  const { notice } = await searchParams;
  const noticeData = notice ? NOTICES[notice] : undefined;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.invite");

  const invitations = await listPendingInvitations(tenantSlug);

  async function handleInvite(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
    "use server";
    const email = formData.get("email") as string;
    const role = formData.get("role") as string;
    const result = await createInvitation(tenantSlug, email, role as "TENANT_ADMIN");
    // Falta confirmar la identidad: el formulario la pide y repite el envío (ADR-078).
    if (!result.ok && result.reauth) return { status: "error", message: result.message, reauth: result.reauth };
    const code = !result.ok ? result.code.toLowerCase() : result.warning ? "mail_failed" : "sent";
    redirect(`/t/${tenantSlug}/admin/invitations?notice=${code}`);
  }

  async function handleResend(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
    "use server";
    const result = await resendInvitation(tenantSlug, String(formData.get("invitationId") ?? ""));
    if (!result.ok && result.reauth) return { status: "error", message: result.message, reauth: result.reauth };
    const code = !result.ok ? result.code.toLowerCase() : result.warning ? "resend_failed" : "resent";
    redirect(`/t/${tenantSlug}/admin/invitations?notice=${code}`);
  }

  async function handleRevoke(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
    "use server";
    const result = await revokeInvitation(tenantSlug, String(formData.get("invitationId") ?? ""));
    redirect(`/t/${tenantSlug}/admin/invitations?notice=${result.ok ? "revoked" : "not_found"}`);
  }

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Administración", href: `/t/${tenantSlug}/admin` },
            { label: "Invitaciones" },
          ]}
          description="Invita usuarios a la empresa por correo electrónico."
          title="Invitaciones"
        />

        {noticeData ? <Alert tone={noticeData.tone}>{noticeData.text}</Alert> : null}

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)]">
          <Card>
            <CardHeader description="Invitaciones pendientes de aceptación." icon={<Mail />} title="Pendientes" />
            <div className="mt-4">
              <DataTable caption="Invitaciones pendientes">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Correo</TableHeaderCell>
                    <TableHeaderCell>Rol</TableHeaderCell>
                    <TableHeaderCell>Invitado por</TableHeaderCell>
                    <TableHeaderCell>Expira</TableHeaderCell>
                    <TableHeaderCell><span className="sr-only">Acciones</span></TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {invitations.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-faint-foreground py-8">
                        No hay invitaciones pendientes.
                      </TableCell>
                    </TableRow>
                  ) : (
                    invitations.map((inv) => (
                      <TableRow key={inv.id}>
                        <TableCell className="font-semibold">{inv.email}</TableCell>
                        <TableCell><StatusBadge label={roleLabel[inv.role] ?? inv.role} tone="info" /></TableCell>
                        <TableCell>{inv.invitedBy.name}</TableCell>
                        <TableCell className="text-xs text-faint-foreground">
                          {formatDay(inv.expiresAt)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-start gap-2">
                            <ActionForm action={handleResend}>
                              <input name="invitationId" type="hidden" value={inv.id} />
                              <ConfirmSubmit
                                confirmLabel="Sí, reenviar"
                                label="Reenviar"
                                message={`¿Reenviar la invitación a ${inv.email}? El enlace anterior dejará de servir.`}
                                size="sm"
                                variant="primary"
                              />
                            </ActionForm>
                            <ActionForm action={handleRevoke}>
                              <input name="invitationId" type="hidden" value={inv.id} />
                              <ConfirmSubmit
                                confirmLabel="Sí, anular"
                                label="Anular"
                                message={`¿Anular la invitación a ${inv.email}? El enlace dejará de servir y se libera el cupo.`}
                                size="sm"
                              />
                            </ActionForm>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </DataTable>
            </div>
          </Card>

          <Card>
            <CardHeader description="Envía una invitación a un nuevo usuario." icon={<Mail />} title="Nueva invitación" />
            {/* La clave cambia con cada invitación nueva: el formulario vuelve a quedar en blanco. */}
            <ServerForm action={handleInvite} className="mt-4 grid gap-3.5" key={invitations[0]?.id ?? "sin-invitaciones"}>
              <Field label="Correo electrónico" name="email" placeholder="usuario@ejemplo.com" type="email" />
              <SelectField help={ROLE_HELP} label="Rol" name="role">
                <RoleOptions />
              </SelectField>
              <SubmitButton>Enviar invitación</SubmitButton>
            </ServerForm>
          </Card>
        </div>
      </div>
    </TenantShell>
  );
}
