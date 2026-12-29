import Link from "next/link";
import { ArrowRight, UserRound } from "lucide-react";
import { AccountHeader } from "@/components/account-header";
import { ActionForm, Alert, Field, SubmitButton } from "@/components/ui";
import { Card } from "@/components/ui/card";
import { cancelEmailChangeAction, changeNameAction, requestEmailChangeAction } from "@/lib/server/account-actions";
import { requireAuthenticatedUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mi cuenta", robots: { index: false, follow: false } };

export default async function AccountPage() {
  const user = await requireAuthenticatedUser();
  const pending = user.pendingEmail && user.pendingEmailExpiresAt && user.pendingEmailExpiresAt > new Date() ? user.pendingEmail : null;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <div className="anim-page grid gap-6">
        <AccountHeader description="Sus datos de acceso." eyebrow="Cuenta" icon={<UserRound aria-hidden />} title="Mi cuenta" />

        <Card className="grid gap-3">
          <h2 className="font-semibold text-foreground">Nombre</h2>
          <ActionForm action={changeNameAction} className="grid gap-3">
            <Field autoComplete="name" defaultValue={user.name} label="Nombre completo" maxLength={100} name="name" />
            <SubmitButton>Guardar nombre</SubmitButton>
          </ActionForm>
        </Card>

        <Card className="grid gap-3">
          <div>
            <h2 className="font-semibold text-foreground">Correo de acceso</h2>
            <p className="break-words text-sm text-muted-foreground">Hoy entra con {user.email}.</p>
          </div>
          {pending ? (
            <Alert tone="info" title="Cambio pendiente">
              <span className="break-words">
                Falta confirmar desde {pending}. Hasta entonces sigue entrando con su correo de siempre.
              </span>
            </Alert>
          ) : null}
          <ActionForm action={requestEmailChangeAction} className="grid gap-3">
            <Field autoComplete="email" help="Le enviaremos un enlace a la dirección nueva para confirmarla." label="Correo nuevo" name="email" type="email" />
            <SubmitButton>Enviar confirmación</SubmitButton>
          </ActionForm>
          {/* El formulario se queda montado aunque no haya pendiente: así se ve el aviso de «anulado». */}
          <ActionForm action={cancelEmailChangeAction}>
            {pending ? (
              <SubmitButton size="sm" variant="outline">
                Cancelar cambio de correo
              </SubmitButton>
            ) : null}
          </ActionForm>
        </Card>

        <div className="flex flex-wrap gap-4 text-sm font-semibold">
          <Link className="inline-flex items-center gap-1.5 text-primary hover:text-primary-hover" href="/account/security">
            Seguridad de la cuenta
            <ArrowRight aria-hidden className="size-4" />
          </Link>
          <Link className="inline-flex items-center gap-1.5 text-primary hover:text-primary-hover" href="/account/sessions">
            Sesiones activas
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
      </div>
    </main>
  );
}
