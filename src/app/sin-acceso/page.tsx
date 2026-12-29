import Link from "next/link";
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { Alert, Card } from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { SubmitButton } from "@/components/ui/button";
import type { TenantStatus } from "@/generated/prisma";
import { logoutAction } from "@/lib/server/actions";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { NO_ACCESS_PATH, resolveHomePath } from "@/lib/server/home-path";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sin acceso", robots: { index: false, follow: false } };

const REASON: Record<TenantStatus, string> = {
  ACTIVE: "está activa",
  SUSPENDED: "está suspendida",
  ARCHIVED: "está archivada",
  CANCELLED: "se dio de baja",
};

export default async function NoAccessPage() {
  const user = await requireAuthenticatedUser();
  // Si mientras tanto recuperó el acceso (o tiene otra empresa activa), sigue a su inicio.
  const home = await resolveHomePath(user.id);
  if (home !== NO_ACCESS_PATH) redirect(home);

  const db = getDb();
  const [team, portal] = await Promise.all([
    db.tenantMembership.findMany({ where: { userId: user.id, active: true }, select: { tenant: { select: { id: true, name: true, status: true } } } }),
    db.customerMembership.findMany({
      where: { userId: user.id, active: true },
      select: { customerAccount: { select: { tenant: { select: { id: true, name: true, status: true } } } } },
    }),
  ]);
  const companies = [
    ...new Map(
      [...team.map((row) => row.tenant), ...portal.map((row) => row.customerAccount.tenant)].map((tenant) => [tenant.id, tenant]),
    ).values(),
  ];

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-10">
      <div className="anim-page w-full max-w-md">
        <Card className="grid gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-warning-soft">
              <Building2 aria-hidden className="size-5 text-warning-strong" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">No puede entrar a su empresa</h1>
          </div>

          {companies.length > 0 ? (
            <Alert tone="warning">
              <ul className="grid gap-1">
                {companies.map((company) => (
                  <li key={company.id}>
                    <strong>{company.name}</strong> {REASON[company.status]}.
                  </li>
                ))}
              </ul>
            </Alert>
          ) : (
            <Alert tone="warning">Su cuenta no tiene acceso a ninguna empresa.</Alert>
          )}

          <p className="text-sm text-muted-foreground">
            Su contraseña es correcta y sus datos se conservan. Pida a la administración de su empresa o al soporte de NCI que revise el acceso.
          </p>

          <div className="flex flex-wrap gap-2">
            <form action={logoutAction}>
              <SubmitButton>Cerrar sesión</SubmitButton>
            </form>
            <Link className={buttonStyles({ variant: "secondary" })} href="/account/security">
              Seguridad de la cuenta
            </Link>
          </div>
        </Card>
      </div>
    </main>
  );
}
