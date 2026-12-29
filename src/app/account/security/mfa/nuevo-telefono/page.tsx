import Link from "next/link";
import { redirect } from "next/navigation";
import { Smartphone } from "lucide-react";
import { AccountHeader } from "@/components/account-header";
import { PhoneReplaceFlow } from "@/components/phone-replace-flow";
import { getCurrentSession, requireAuthenticatedUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { userHasMfaActive } from "@/lib/server/mfa";
import { hasRecentRecoveryProof } from "@/lib/server/mfa-replace";

export const dynamic = "force-dynamic";
export const metadata = { title: "Registrar teléfono nuevo", robots: { index: false, follow: false } };

export default async function NewPhonePage() {
  const user = await requireAuthenticatedUser();
  if (!(await userHasMfaActive(user.id))) redirect("/account/security/mfa/setup");
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  const [hasProof, remaining] = await Promise.all([
    hasRecentRecoveryProof(user.id, session.id),
    getDb().mfaRecoveryCode.count({ where: { userId: user.id, usedAt: null } }),
  ]);

  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <div className="anim-page grid gap-6">
        <AccountHeader
          description={`Si perdió o cambió el teléfono, registre el nuevo ahora. Le quedan ${remaining} códigos de recuperación.`}
          eyebrow="Seguridad"
          icon={<Smartphone aria-hidden />}
          title="Registrar teléfono nuevo"
        />
        <PhoneReplaceFlow needsRecoveryCode={!hasProof} />
        <Link className="text-center text-sm font-semibold text-muted-foreground hover:text-foreground" href="/inicio">
          Ahora no, continuar
        </Link>
      </div>
    </main>
  );
}
