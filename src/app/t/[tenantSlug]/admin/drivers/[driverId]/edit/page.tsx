import { isUuid } from "@/lib/ids";
import { Edit, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { TenantShell } from "@/components/shell/tenant-shell";
import {
  Alert,
  Card,
  CardHeader,
  CheckboxField,
  Field,
  PageHeader,
  SelectField,
  SubmitButton,
  ServerForm,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { updateDriverAction } from "@/lib/server/tenant-user-actions";
import { updateDriverAuthorizationsAction } from "@/lib/server/driver-authorization-actions";
import { driverAuthorizationCodes } from "@/lib/domain/driver-authorizations";
import { linkDriverUserAction } from "@/lib/server/driver-link-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Editar conductor", robots: { index: false } };

const LINK_NOTICES: Record<string, { tone: "success" | "warning"; message: string }> = {
  vinculado: { tone: "success", message: "Cuenta vinculada. El conductor ya ve sus viajes en la app." },
  desvinculado: { tone: "success", message: "Cuenta desvinculada." },
  "usuario-no-valido": { tone: "warning", message: "Esa cuenta no está disponible: debe ser un usuario con rol Conductor que no esté vinculado a otra ficha." },
};

export default async function EditDriverPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string; driverId: string }>;
  searchParams: Promise<{ aviso?: string | string[] }>;
}) {
  const { tenantSlug, driverId } = await params;
  if (!isUuid(driverId)) notFound();
  const { aviso } = await searchParams;
  const notice = typeof aviso === "string" ? LINK_NOTICES[aviso] : undefined;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");
  const db = getDb();

  const driver = await db.driver.findFirst({
    where: { id: driverId, tenantId: tenant.id },
  });
  if (!driver) notFound();

  const boundAction = updateDriverAction.bind(null, tenantSlug, driverId);
  // Cuentas con rol Conductor de este tenant que aun no estan vinculadas a otra ficha (o la de esta ficha).
  const driverUsers = await db.tenantMembership.findMany({
    where: { tenantId: tenant.id, role: "DRIVER", active: true },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  const linkedElsewhere = new Set(
    (await db.driver.findMany({ where: { tenantId: tenant.id, userId: { not: null }, id: { not: driverId } }, select: { userId: true } })).map((row) => row.userId),
  );
  const candidates = driverUsers.map((row) => row.user).filter((account) => !linkedElsewhere.has(account.id));
  const authorized = new Set(driverAuthorizationCodes(driver.authorizations));
  // Los apagados solo salen si el conductor ya los tenía, para no quitarlos sin querer.
  const serviceTypes = (
    await db.serviceType.findMany({
      where: { tenantId: tenant.id },
      select: { code: true, name: true, active: true },
      orderBy: { name: "asc" },
    })
  ).filter((service) => service.active || authorized.has(service.code));

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Conductores", href: `/t/${tenantSlug}/admin/drivers` },
            { label: driver.name },
          ]}
          description={`Editando conductor ${driver.code}`}
          title="Editar conductor"
        />

        {notice ? <Alert tone={notice.tone}>{notice.message}</Alert> : null}

        <Card className="max-w-lg">
          <CardHeader
            description="Modifique los datos del conductor."
            icon={<Edit />}
            title="Datos del conductor"
          />
          <ServerForm action={boundAction} className="mt-4 grid gap-4">
            <Field defaultValue={driver.name} label="Nombre completo" name="name" />
            <Field defaultValue={driver.license} label="Número de licencia" name="license" />
            <Field defaultValue={driver.phone ?? ""} label="Teléfono" name="phone" required={false} />
            <SelectField defaultValue={driver.status} label="Estado" name="status">
              <option value="AVAILABLE">Disponible</option>
              <option value="ON_TRIP">En viaje</option>
              <option value="OFF_DUTY">Fuera de servicio</option>
              <option value="INACTIVE">Inactivo</option>
            </SelectField>
            <SubmitButton>Guardar cambios</SubmitButton>
          </ServerForm>
        </Card>

        <Card className="max-w-lg">
          <CardHeader
            description="Marque lo que puede hacer. Si no marca ninguno, se le puede asignar cualquier servicio."
            icon={<ShieldCheck />}
            title="Servicios autorizados"
          />
          {serviceTypes.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Todavía no hay tipos de servicio.</p>
          ) : (
            <ServerForm
              action={updateDriverAuthorizationsAction.bind(null, tenantSlug, driverId)}
              className="mt-4 grid gap-1"
              resetOnSuccess={false}
              testId="driver-authorizations"
            >
              {serviceTypes.map((service) => (
                <CheckboxField
                  defaultChecked={authorized.has(service.code)}
                  key={service.code}
                  label={service.active ? service.name : `${service.name} (apagado)`}
                  name="serviceCode"
                  value={service.code}
                />
              ))}
              <SubmitButton>Guardar autorizaciones</SubmitButton>
            </ServerForm>
          )}
        </Card>

        <Card className="max-w-lg">
          <CardHeader
            description="Para que el conductor vea sus viajes en la app, vincule su ficha con su cuenta de usuario (rol Conductor)."
            icon={<Edit />}
            title="Cuenta de acceso a la app"
          />
          {candidates.length === 0 && !driver.userId ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No hay cuentas con rol Conductor disponibles. Cree el usuario en Usuarios (rol Conductor) y vuelva aquí.
            </p>
          ) : (
            <form action={linkDriverUserAction.bind(null, tenantSlug, driverId)} className="mt-4 grid gap-3">
              <SelectField
                allowEmpty
                defaultValue={driver.userId ?? ""}
                label="Cuenta del conductor"
                name="userId"
                options={candidates.map((account) => ({ value: account.id, label: `${account.name} (${account.email})` }))}
                placeholder="Sin cuenta vinculada"
              />
              <SubmitButton>Guardar vínculo</SubmitButton>
            </form>
          )}
        </Card>
      </div>
    </TenantShell>
  );
}
