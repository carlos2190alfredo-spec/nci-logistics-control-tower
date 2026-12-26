import { UserPlus } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Alert,
  Card,
  CardHeader,
  Field,
  PageHeader,
  SubmitButton,
} from "@/components/ui";
import { OfflineForm } from "@/components/offline/offline-form";
import { requireTenantPermission } from "@/lib/server/auth";
import { createDriverAction } from "@/lib/server/tenant-user-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Nuevo conductor", robots: { index: false } };

const DRIVER_ERRORS: Record<string, string> = {
  datos: "Revise los datos: el nombre, el código (2 a 20 caracteres) y la licencia son obligatorios.",
  codigo: "Ya existe un conductor con ese código. Use otro.",
  limite: "Su plan no admite más conductores activos. Marque alguno como inactivo o solicite ampliar el plan a NCI Automation.",
};

export default async function NewDriverPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { tenantSlug } = await params;
  const { error } = await searchParams;
  const errorMessage = typeof error === "string" ? DRIVER_ERRORS[error] : undefined;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");
  const boundAction = createDriverAction.bind(null, tenantSlug);

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Conductores", href: `/t/${tenantSlug}/admin/drivers` },
            { label: "Nuevo" },
          ]}
          description="Registrar un nuevo conductor en la empresa."
          title="Crear conductor"
        />

        {errorMessage ? (
          <Alert tone="danger">{errorMessage}</Alert>
        ) : null}

        <Card className="max-w-lg">
          <CardHeader
            description="Complete los datos del conductor."
            icon={<UserPlus />}
            title="Datos del conductor"
          />
          <OfflineForm
            action={boundAction}
            actionId="driver.create"
            className="mt-4 grid gap-4"
            offlineLabel="Crear conductor"
          >
            <Field label="Nombre completo" name="name" placeholder="Pedro Martinez" />
            <Field help="Código único dentro de la empresa." label="Código" name="code" placeholder="DRV-001" />
            <Field label="Número de licencia" name="license" placeholder="LC-123456" />
            <Field label="Teléfono" name="phone" placeholder="+507 6000-0000" required={false} />
            <SubmitButton>Crear conductor</SubmitButton>
          </OfflineForm>
        </Card>
      </div>
    </TenantShell>
  );
}
