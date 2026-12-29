import { ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { ActionForm, Card, CardHeader, ConfirmSubmit, Field, PageHeader } from "@/components/ui";
import { requirePlatformRole } from "@/lib/server/auth";
import { resetMfaByPlatformAction } from "@/lib/server/mfa-reset-actions";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cuentas", robots: { index: false } };

export default async function PlatformAccountsPage() {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: "Plataforma", href: "/platform" }, { label: "Cuentas" }]}
          description="Ayuda a una persona que perdió el acceso."
          title="Cuentas"
        />

        <Card className="max-w-xl">
          <CardHeader
            description="Para quien perdió el teléfono y los códigos de recuperación. Se cierran sus sesiones y, al entrar con su contraseña, podrá registrar el teléfono nuevo. Compruebe antes quién lo pide: queda en la auditoría."
            icon={<ShieldCheck />}
            title="Reiniciar la verificación en dos pasos"
          />
          <ActionForm action={resetMfaByPlatformAction} className="mt-4 grid gap-3">
            {/* El correo va dentro de la confirmación: Intro fuera de ella no puede reiniciar nada. */}
            <ConfirmSubmit
              confirmLabel="Sí, reiniciar"
              label="Reiniciar una cuenta"
              message="Escriba el correo de la cuenta. Esa persona quedará sin segundo paso de acceso hasta que registre uno nuevo."
            >
              <Field autoComplete="off" label="Correo de la cuenta" name="email" required type="email" />
            </ConfirmSubmit>
          </ActionForm>
        </Card>
      </div>
    </AppShell>
  );
}
