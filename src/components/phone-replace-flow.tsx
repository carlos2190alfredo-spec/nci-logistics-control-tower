"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { confirmPhoneReplacementAction, startPhoneReplacementAction } from "@/lib/server/mfa-actions";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/button";
import { buttonStyles } from "@/components/ui/button-styles";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";

export function PhoneReplaceFlow({ needsRecoveryCode }: { needsRecoveryCode: boolean }) {
  const [started, startAction] = useActionState(startPhoneReplacementAction, null);
  const [confirmed, confirmAction] = useActionState(confirmPhoneReplacementAction, null);
  const [qrSvg, setQrSvg] = useState("");
  const setup = started && "ticket" in started ? started : null;
  const codes = confirmed && "recoveryCodes" in confirmed ? confirmed.recoveryCodes : null;

  useEffect(() => {
    if (!setup?.uri) return;
    let cancelled = false;
    import("qrcode").then((QRCode) => {
      QRCode.toString(setup.uri, { type: "svg", margin: 2 }).then((svg) => {
        if (!cancelled) setQrSvg(svg);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [setup?.uri]);

  if (codes) {
    return (
      <Card className="grid gap-4">
        <Alert tone="success" title="Teléfono nuevo registrado">
          El anterior ya no sirve. Guarde estos códigos de recuperación nuevos: no se mostrarán de nuevo.
        </Alert>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted p-4 font-mono text-sm" data-testid="recovery-codes-list">
          {codes.map((code) => (
            <p key={code}>{code}</p>
          ))}
        </div>
        <Link className={buttonStyles({ variant: "primary" })} href="/inicio">
          Continuar a la aplicación
        </Link>
      </Card>
    );
  }

  if (!setup) {
    return (
      <Card>
        <form action={startAction} className="grid gap-4">
          <Field autoComplete="current-password" label="Contraseña" name="password" type="password" />
          {needsRecoveryCode ? <Field autoComplete="off" label="Código de recuperación" name="recoveryCode" /> : null}
          {started && "error" in started ? <Alert tone="danger">{started.error}</Alert> : null}
          <SubmitButton size="lg" variant="secondary">
            Continuar
          </SubmitButton>
        </form>
      </Card>
    );
  }

  return (
    <Card className="grid gap-5">
      <div>
        <p className="font-semibold text-foreground">Paso 1: escanee este código con el teléfono nuevo</p>
        <p className="mt-1 text-sm text-muted-foreground">Use su aplicación autenticadora (Google Authenticator, Authy, 1Password).</p>
      </div>
      {qrSvg ? (
        <div className="mx-auto w-48 rounded-xl border border-border bg-white p-3" dangerouslySetInnerHTML={{ __html: qrSvg }} data-testid="mfa-qr-code" />
      ) : (
        <div className="mx-auto flex size-48 items-center justify-center rounded-xl border border-border bg-muted">
          <p className="text-xs text-muted-foreground">Generando QR...</p>
        </div>
      )}
      <div>
        <p className="text-sm font-medium text-foreground">¿No puede escanear? Escriba este código a mano:</p>
        <code className="mt-2 block break-all rounded-lg border border-border bg-muted px-3 py-2 font-mono text-sm tracking-wider" data-testid="mfa-manual-secret">
          {setup.secret}
        </code>
      </div>
      <p className="font-semibold text-foreground">Paso 2: escriba el código que muestra el teléfono nuevo</p>
      <form action={confirmAction} className="grid gap-4">
        <input name="ticket" type="hidden" value={setup.ticket} />
        <Field autoComplete="one-time-code" inputMode="numeric" label="Código de verificación" maxLength={6} name="code" placeholder="000000" />
        {confirmed && "error" in confirmed ? <Alert tone="danger">{confirmed.error}</Alert> : null}
        <SubmitButton size="lg" variant="secondary">
          Registrar teléfono nuevo
        </SubmitButton>
      </form>
    </Card>
  );
}
