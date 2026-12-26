import { RoleOptions, ROLE_HELP } from "@/components/tenant/role-options";
import { UserPlus } from "lucide-react";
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
import { createTenantUserAction } from "@/lib/server/tenant-user-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Nuevo usuario", robots: { index: false } };

export default async function NewTenantUserPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.users.manage");
  const boundAction = createTenantUserAction.bind(null, tenantSlug);

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Administración", href: `/t/${tenantSlug}/admin` },
            { label: "Usuarios", href: `/t/${tenantSlug}/admin/users` },
            { label: "Nuevo" },
          ]}
          description="Crear un nuevo usuario con acceso a la empresa."
          title="Crear usuario"
        />

        <Card className="max-w-lg">
          <CardHeader
            description="Complete los datos del nuevo usuario."
            icon={<UserPlus />}
            title="Datos del usuario"
          />
          <ServerForm action={boundAction} className="mt-4 grid gap-4">
            <Field label="Nombre completo" name="name" placeholder="Juan Perez" />
            <Field label="Correo electrónico" name="email" placeholder="usuario@empresa.com" type="email" />
            <p className="text-sm text-muted-foreground">
              La persona recibe un correo con un enlace para definir su propia contraseña. Si ya tiene una cuenta, use una invitación.
            </p>
            <SelectField help={ROLE_HELP} label="Rol" name="role">
              <RoleOptions />
            </SelectField>
            <SubmitButton>Crear usuario</SubmitButton>
          </ServerForm>
        </Card>
      </div>
    </TenantShell>
  );
}
