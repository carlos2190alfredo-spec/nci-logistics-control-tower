import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { getPartialSession } from "@/lib/server/auth";
import { MfaVerifyForm } from "@/components/mfa-verify-form";
import { PasskeyLogin } from "@/components/security/passkey-login";
import { logger } from "@/lib/server/logger";
import { countPasskeys } from "@/lib/server/passkeys";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verificación en dos pasos", robots: "noindex, nofollow" };

export default async function MfaVerifyPage() {
  const session = await getPartialSession();
  if (!session) redirect("/login");
  if (session.authLevel !== "PARTIAL_MFA_PENDING") redirect("/login");
  // Si las llaves no se pueden leer, el código de 6 dígitos tiene que seguir funcionando.
  const hasPasskey = await countPasskeys(session.userId)
    .then((count) => count > 0)
    .catch((error: unknown) => {
      logger.error("passkeys unavailable", { service: "auth", outcome: "DEGRADED", reason: error instanceof Error ? error.message : "unknown" });
      return false;
    });

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-10">
      <div className="anim-page w-full max-w-md">
        <div className="rounded-2xl border border-border bg-surface p-7 shadow-md">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10">
              <ShieldCheck aria-hidden className="size-5 text-primary" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Verificación requerida</p>
              <h1 className="text-xl font-bold tracking-tight text-foreground">Autenticación de dos factores</h1>
            </div>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            Ingrese el código de 6 dígitos de su aplicación autenticadora para completar el inicio de sesión.
          </p>
          <div className="mt-6 grid gap-4">
            {hasPasskey ? <PasskeyLogin /> : null}
            <MfaVerifyForm />
          </div>
        </div>
        <p className="mt-4 text-center text-xs text-faint-foreground">
          ¿Perdió su dispositivo? Use un código de recuperación.
        </p>
      </div>
    </main>
  );
}
