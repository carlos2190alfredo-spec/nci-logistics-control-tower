"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { Fingerprint } from "lucide-react";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button-styles";
import { beginPasskeyLoginAction, finishPasskeyLoginAction } from "@/lib/server/passkey-actions";

/** Segundo paso del acceso con huella o llave (ADR-074). Si la persona cancela, el código sigue disponible. */
export function PasskeyLogin() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function use() {
    setError(null);
    startTransition(async () => {
      let response;
      try {
        const started = await beginPasskeyLoginAction();
        if (!started.ok) return setError(started.message);
        response = await startAuthentication({ optionsJSON: started.options });
      } catch {
        return setError("Se canceló o se agotó el tiempo. Intente de nuevo o use el código.");
      }
      // Fuera del try: con éxito la acción redirige, y esa redirección no es un error que haya que atrapar.
      const result = await finishPasskeyLoginAction(response);
      if (result) setError(result.message);
    });
  }

  return (
    <div className="grid gap-2">
      <button className={buttonStyles({ size: "lg", className: "w-full" })} disabled={pending} onClick={use} type="button">
        <Fingerprint aria-hidden className="size-5" />
        Usar huella o llave
      </button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <p className="text-center text-xs text-muted-foreground">o escriba su código</p>
    </div>
  );
}
