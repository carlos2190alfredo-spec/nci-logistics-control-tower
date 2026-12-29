import { isUuid } from "@/lib/ids";
import { Edit, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { ResetMfaForm } from "@/components/reset-mfa-form";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Card,
  CardHeader,
  Field,
  PageHeader,
  SelectField,
  SubmitButton,
  ServerForm,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { resetTeamMemberMfaAction } from "@/lib/server/mfa-reset-actions";
import { updateTenantUserAction } from "@/lib/server/tenant-user-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Editar usuario", robots: { index: false } };

export default async function EditTenantUserPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; membershipId: string }>;
}) {
  const { tenantSlug, membershipId } = await params;
  if (!isUuid(membershipId)) notFound();
  const { user, tenant, membership: viewer } = await requireTenantPermission(tenantSlug, "tenant.users.manage");
  const db = getDb();

  const membership = await db.tenantMembership.findFirst({
    where: { id: membershipId, tenantId: tenant.id },
    include: { user: { include: { mfaSecret: { select: { verified: true } } } } },
  });
  if (!membership) notFound();

  const boundAction = updateTenantUserAction.bind(null, tenantSlug, membershipId);

  return (
    <TenantShell role={viewer.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Administración", href: `/t/${tenantSlug}/admin` },
            { label: "Usuarios", href: `/t/${tenantSlug}/admin/users` },
            { label: membership.user.name },
          ]}
          description={`Editando ${membership.user.email}`}
          title="Editar usuario"
        />

        <Card className="max-w-lg">
          <CardHeader
            description="Modifique los datos del usuario."
            icon={<Edit />}
            title="Datos del usuario"
          />
          <ServerForm action={boundAction} className="mt-4 grid gap-4">
            <Field defaultValue={membership.user.name} label="Nombre completo" name="name" />
            <SelectField defaultValue={membership.role} label="Rol" name="role">
              {/* Sin esta opcion el navegador enviaria TENANT_ADMIN al editar a un propietario.
                  Solo un propietario puede verla/asignarla; el servidor lo vuelve a exigir. */}
              {membership.role === "TENANT_OWNER" || viewer.role === "TENANT_OWNER" ? (
                <option value="TENANT_OWNER">Propietario</option>
              ) : null}
              <option value="TENANT_ADMIN">Administrador</option>
              <option value="OPERATIONS_MANAGER">Gerente de operaciones</option>
              <option value="DISPATCHER">Despachador</option>
              <option value="SAFETY_MANAGER">Gerente de seguridad</option>
              <option value="DRIVER">Conductor</option>
              <option value="SUPERVISOR">Supervisor</option>
              <option value="FINANCE">Finanzas</option>
              <option value="COMPLIANCE">Cumplimiento</option>
              <option value="MAINTENANCE">Mantenimiento</option>
              <option value="CUSTOMER_SERVICE">Servicio al cliente</option>
              <option value="AUDITOR">Auditor</option>
            </SelectField>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                className="size-4 rounded border-border accent-primary"
                defaultChecked={membership.active}
                name="active"
                type="checkbox"
              />
              Usuario activo
            </label>
            <SubmitButton>Guardar cambios</SubmitButton>
          </ServerForm>
        </Card>

        {membership.userId !== user.id ? (
          <Card className="max-w-lg">
            <CardHeader
              description={
                membership.user.mfaSecret?.verified
                  ? "Reiníciela solo si esta persona perdió el teléfono y los códigos de recuperación."
                  : "Esta persona no tiene la verificación en dos pasos activada."
              }
              icon={<ShieldCheck />}
              title="Verificación en dos pasos"
            />
            <div className="mt-4">
              <ResetMfaForm
                action={resetTeamMemberMfaAction.bind(null, tenantSlug)}
                active={Boolean(membership.user.mfaSecret?.verified)}
                fields={{ membershipId: membership.id }}
                name={membership.user.name}
              />
            </div>
          </Card>
        ) : null}
      </div>
    </TenantShell>
  );
}
