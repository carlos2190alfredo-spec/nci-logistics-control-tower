import { ShieldCheck } from "lucide-react";
import { getCurrentSession, requireAuthenticatedUser } from "@/lib/server/auth";
import { hasRecentIdentity, userHasMfaActive } from "@/lib/server/mfa";
import { ConfirmIdentityCard } from "@/components/confirm-identity-card";
import { MfaSetupFlow } from "@/components/mfa-setup-flow";
import { MfaManagePanel } from "@/components/mfa-manage-panel";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Configurar autenticación de dos factores",
  robots: { index: false, follow: false },
};

export default async function MfaSetupPage() {
  const user = await requireAuthenticatedUser();
  const hasMfa = await userHasMfaActive(user.id);
  // Activar un segundo factor pide identidad reciente (ADR-078): con la sesión ya vieja se pregunta antes del QR.
  const session = hasMfa ? null : await getCurrentSession();
  const confirmFirst = session !== null && !(await hasRecentIdentity(user.id, session.id));

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <div className="anim-page grid gap-6">
        <header className="grid gap-1">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-faint-foreground">Seguridad</p>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <ShieldCheck aria-hidden className="size-5 text-primary" />
            {hasMfa ? "Administrar autenticación de dos factores" : "Configurar autenticación de dos factores"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {hasMfa
              ? "Su cuenta está protegida con un segundo factor. Puede desactivarlo o regenerar códigos de recuperación."
              : "Proteja su cuenta con un código temporal generado por una aplicación autenticadora."}
          </p>
        </header>

        {hasMfa ? <MfaManagePanel /> : confirmFirst ? <ConfirmIdentityCard /> : <MfaSetupFlow userEmail={user.email} />}
      </div>
    </main>
  );
}
