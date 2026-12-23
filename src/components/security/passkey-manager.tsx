"use client";

import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Card, Collapsible } from "@/components/ui";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button-styles";
import { Field } from "@/components/ui/field";
import { beginPasskeyRegistrationAction, finishPasskeyRegistrationAction, removePasskeyAction } from "@/lib/server/passkey-actions";

export type PasskeyRow = { id: string; name: string; added: string; lastUsed: string | null };

const CANCELLED = "Se canceló o se agotó el tiempo. Intente de nuevo.";

/** Alta y baja de llaves de acceso (ADR-074). Cada cambio vuelve a pedir contraseña y un segundo factor. */
export function PasskeyManager({ passkeys }: { passkeys: PasskeyRow[] }) {
  const router = useRouter();
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setMessage(null);
    if (!browserSupportsWebAuthn()) {
      setMessage({ tone: "danger", text: "Este navegador no admite llaves de acceso." });
      return;
    }
    startTransition(async () => {
      try {
        const started = await beginPasskeyRegistrationAction(data);
        if (!started.ok) return setMessage({ tone: "danger", text: started.message });
        const response = await startRegistration({ optionsJSON: started.options });
        const result = await finishPasskeyRegistrationAction(String(data.get("name") ?? ""), response);
        if (result.status === "idle") return;
        setMessage({ tone: result.status === "success" ? "success" : "danger", text: result.message });
        if (result.status === "success") {
          form.reset();
          router.refresh();
        }
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        setMessage({ tone: "danger", text: name === "InvalidStateError" ? "Esa llave ya está registrada." : CANCELLED });
      }
    });
  }

  return (
    <Card className="grid gap-4" data-testid="passkeys">
      <div>
        <h2 className="font-semibold text-foreground">Huella o llave de acceso</h2>
        <p className="text-sm text-muted-foreground">
          Use la huella, la cara, el PIN del aparato o una llave de seguridad en lugar del código de 6 dígitos. El código y los
          códigos de recuperación siguen funcionando.
        </p>
      </div>

      {passkeys.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no tiene llaves.</p>
      ) : (
        <ul className="grid gap-2">
          {passkeys.map((passkey) => (
            <li className="rounded-lg border border-border p-3" data-testid="passkey-row" key={passkey.id}>
              <p className="font-medium text-foreground">{passkey.name}</p>
              <p className="text-xs text-muted-foreground">
                Agregada el {passkey.added} · {passkey.lastUsed ? `usada por última vez el ${passkey.lastUsed}` : "aún sin usar"}
              </p>
              <div className="mt-2">
                <Collapsible summary={`Quitar «${passkey.name}»`}>
                  <ActionForm action={removePasskeyAction} className="grid gap-3 pt-2">
                    <input name="passkeyId" type="hidden" value={passkey.id} />
                    <Field autoComplete="current-password" id={`password-${passkey.id}`} label="Contraseña" name="password" required type="password" />
                    <Field autoComplete="one-time-code" id={`code-${passkey.id}`} label="Código del autenticador o de recuperación" maxLength={40} name="code" required />
                    <button className={buttonStyles({ size: "md", variant: "secondary" })} type="submit">
                      Quitar llave
                    </button>
                  </ActionForm>
                </Collapsible>
              </div>
            </li>
          ))}
        </ul>
      )}

      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}

      <Collapsible summary="Agregar huella o llave">
        <form className="grid gap-3 pt-2" onSubmit={add}>
          <Field id="passkey-name" label="Nombre para reconocerla" maxLength={60} name="name" placeholder="Huella de mi teléfono" required />
          <Field autoComplete="current-password" id="passkey-password" label="Su contraseña" name="password" required type="password" />
          <Field autoComplete="one-time-code" id="passkey-code" inputMode="numeric" label="Código del autenticador" maxLength={6} name="code" required />
          <button className={buttonStyles({ size: "md" })} disabled={pending} type="submit">
            Agregar huella o llave
          </button>
        </form>
      </Collapsible>
    </Card>
  );
}
