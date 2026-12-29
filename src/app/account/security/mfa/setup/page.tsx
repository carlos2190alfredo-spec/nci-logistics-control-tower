import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { AccountHeader } from "@/components/account-header";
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
        <AccountHeader
          description={
            hasMfa
              ? "Su cuenta está protegida con un segundo factor. Puede desactivarlo o regenerar códigos de recuperación."
              : "Proteja su cuenta con un código temporal generado por una aplicación autenticadora."
          }
          eyebrow="Seguridad"
          icon={<ShieldCheck aria-hidden />}
          title={hasMfa ? "Administrar autenticación de dos factores" : "Configurar autenticación de dos factores"}
        />

        {hasMfa ? <MfaManagePanel /> : confirmFirst ? <ConfirmIdentityCard /> : <MfaSetupFlow userEmail={user.email} />}
        {hasMfa ? (
          <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href="/account/security/mfa/nuevo-telefono">
            Cambié o perdí el teléfono: registrar uno nuevo
          </Link>
        ) : null}
      </div>
    </main>
  );
}
