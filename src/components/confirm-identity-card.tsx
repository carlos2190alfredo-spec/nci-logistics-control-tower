"use client";

import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { IdentityForm } from "@/components/ui/identity-dialog";

/** Se muestra en lugar de la configuración de MFA (ADR-078): sin segundo factor todavía, se confirma con la contraseña. */
export function ConfirmIdentityCard() {
  const router = useRouter();
  return (
    <Card className="grid gap-4">
      <div>
        <p className="font-semibold text-foreground">Confirme que es usted</p>
        <p className="mt-1 text-sm text-muted-foreground">Antes de añadir un segundo factor, escriba su contraseña.</p>
      </div>
      <IdentityForm methods={{ mfa: false, passkey: false }} onConfirmed={() => router.refresh()} />
    </Card>
  );
}
