import { Lock } from "lucide-react";
import type { TenantRole } from "@/generated/prisma";
import { TenantShell } from "@/components/shell/tenant-shell";
import { Card, CardHeader, PageHeader } from "@/components/ui";

/**
 * Lo que ve quien entra a una sección que su plan no incluye (AUTZ-06): el mensaje en la misma dirección, sin
 * redirigir. No sustituye a las comprobaciones del servidor, que rechazan las acciones y las descargas.
 */
export function PlanNotIncludedNotice({ title }: { title: string }) {
  return (
    <Card data-testid="plan-not-included">
      <CardHeader
        description="Para usarlo, solicite ampliar el plan a NCI Automation. Lo que ya esté registrado se conserva."
        icon={<Lock />}
        title={`${title}: no incluido en su plan`}
      />
    </Card>
  );
}

/** La misma nota como página completa del centro de control. El tenant y el rol llegan verificados por la página. */
export function PlanNotIncludedScreen({
  tenant,
  userName,
  role,
  title,
}: {
  tenant: { slug: string; name: string };
  userName: string;
  role: TenantRole;
  title: string;
}) {
  return (
    <TenantShell role={role} tenant={tenant} userName={userName}>
      <div className="anim-page grid gap-6">
        <PageHeader breadcrumbs={[{ label: tenant.name, href: `/t/${tenant.slug}` }, { label: title }]} title={title} />
        <PlanNotIncludedNotice title={title} />
      </div>
    </TenantShell>
  );
}
