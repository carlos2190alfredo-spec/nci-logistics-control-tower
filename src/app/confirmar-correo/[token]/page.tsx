import Link from "next/link";
import { MailCheck } from "lucide-react";
import { ActionForm, Alert, SubmitButton } from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { Card } from "@/components/ui/card";
import { confirmEmailChangeAction } from "@/lib/server/account-actions";
import { getCurrentSession } from "@/lib/server/auth";
import { findPendingEmailChange } from "@/lib/server/email-change";
import { loginPathForEmailChange } from "@/lib/server/next-path";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirmar correo nuevo", robots: { index: false, follow: false } };

/** Abrir el enlace solo muestra la pregunta: nada cambia hasta pulsar el botón (un antivirus del correo lo abre solo). */
export default async function ConfirmEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await getCurrentSession();
  const signedIn = session && session.authLevel !== "PARTIAL_MFA_PENDING" ? session : null;
  const pending = signedIn ? await findPendingEmailChange(token) : null;
  const mine = pending && pending.userId === signedIn?.userId ? pending : null;

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-10">
      <div className="anim-page w-full max-w-md">
        <Card className="grid gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
              <MailCheck aria-hidden className="size-5 text-primary" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">Confirmar correo nuevo</h1>
          </div>

          {!signedIn ? (
            <>
              <p className="text-sm text-muted-foreground">
                Entre con su correo actual y su contraseña. Después vuelva a abrir el enlace que le enviamos.
              </p>
              <Link className={buttonStyles({ variant: "primary" })} href={loginPathForEmailChange(token)}>
                Iniciar sesión
              </Link>
            </>
          ) : mine ? (
            <>
              <p className="break-all text-sm text-muted-foreground">
                Su correo de acceso pasará de <strong>{mine.currentEmail}</strong> a <strong>{mine.newEmail}</strong>. Se cerrarán sus sesiones y tendrá que volver a entrar.
              </p>
              <ActionForm action={confirmEmailChangeAction} className="grid gap-3">
                <input name="token" type="hidden" value={token} />
                <SubmitButton>Confirmar correo nuevo</SubmitButton>
              </ActionForm>
            </>
          ) : (
            <>
              <Alert tone="warning">El enlace venció, ya se usó o es de otra cuenta.</Alert>
              <Link className={buttonStyles({ variant: "secondary" })} href="/account">
                Ir a Mi cuenta
              </Link>
            </>
          )}
        </Card>
      </div>
    </main>
  );
}
