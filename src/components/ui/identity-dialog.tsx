"use client";

/**
 * Ventana para confirmar la identidad antes de una acción delicada (SEG-08, ADR-078). Solo recoge la prueba: quien
 * decide si vale es el servidor, y la acción se vuelve a comprobar allí.
 *
 * `IdentityForm` es el contenido (también se usa suelto en la pantalla de MFA); `IdentityDialog` lo pone en un
 * `<dialog>` modal. Se cargan solo cuando hacen falta (`ServerForm` los importa en diferido).
 */
import { startAuthentication } from "@simplewebauthn/browser";
import { Fingerprint, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button-styles";
import { Field } from "@/components/ui/field";
import { GENERIC_ACTION_ERROR_MESSAGE, isFrameworkControlFlowError } from "@/components/ui/form-submit";
import type { ReauthMethods } from "@/lib/server/action-result";
import { requireRecentMfaOrPasswordAction } from "@/lib/server/mfa-actions";
import { beginPasskeyReauthAction, finishPasskeyReauthAction } from "@/lib/server/passkey-actions";

export type IdentityFormProps = {
  methods: ReauthMethods;
  onConfirmed: () => void;
  /** Sin él no se pinta el botón "Cancelar". */
  onCancel?: () => void;
};

export function IdentityForm({ methods, onConfirmed, onCancel }: IdentityFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  /** `step` devuelve el mensaje de error, o `null` si la identidad quedó confirmada. */
  function run(step: () => Promise<string | null>) {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const failure = await step();
        startTransition(() => (failure === null ? onConfirmed() : setError(failure)));
      } catch (caught) {
        // La sesión venció: el servidor redirige al acceso y eso lo resuelve el router.
        if (isFrameworkControlFlowError(caught)) throw caught;
        startTransition(() => setError(GENERIC_ACTION_ERROR_MESSAGE));
      }
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    run(async () => {
      const result = await requireRecentMfaOrPasswordAction(null, formData);
      return "error" in result ? (result.error ?? GENERIC_ACTION_ERROR_MESSAGE) : null;
    });
  }

  function usePasskey() {
    run(async () => {
      const started = await beginPasskeyReauthAction();
      if (!started.ok) return started.message;
      let response;
      try {
        response = await startAuthentication({ optionsJSON: started.options });
      } catch {
        return "Se canceló o se agotó el tiempo. Intente de nuevo o use el código.";
      }
      const result = await finishPasskeyReauthAction(response);
      return "ok" in result ? null : result.message;
    });
  }

  return (
    <form className="grid gap-3" data-testid="identity-form" method="dialog" onSubmit={handleSubmit}>
      {methods.mfa ? (
        <>
          <Field autoComplete="one-time-code" label="Código de verificación" name="code" type="text" />
          <p className="text-xs text-muted-foreground">
            El de su aplicación autenticadora, o un código de recuperación. Si acaba de usar uno, espere el siguiente.
          </p>
        </>
      ) : (
        <Field autoComplete="current-password" label="Contraseña" name="password" type="password" />
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <button aria-busy={pending} className={buttonStyles({})} disabled={pending} type="submit">
          {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          Confirmar y continuar
        </button>
        {methods.passkey ? (
          <button className={buttonStyles({ variant: "outline" })} disabled={pending} onClick={usePasskey} type="button">
            <Fingerprint aria-hidden className="size-4" />
            Usar huella o llave
          </button>
        ) : null}
        {onCancel ? (
          <button className={buttonStyles({ variant: "outline" })} disabled={pending} onClick={onCancel} type="button">
            Cancelar
          </button>
        ) : null}
      </div>
    </form>
  );
}

export function IdentityDialog({ methods, onConfirmed, onCancel }: Required<IdentityFormProps>) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // jsdom no trae `showModal`; en el navegador deja el resto de la página inerte.
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    dialog.querySelector("input")?.focus();
    return () => {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
    };
  }, []);

  return (
    <dialog
      aria-labelledby={titleId}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] whitespace-normal rounded-xl border border-border bg-surface p-5 text-left text-foreground shadow-lg backdrop:bg-black/50"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      ref={ref}
    >
      <div className="grid gap-3">
        <h2 className="text-lg font-semibold" id={titleId}>
          Confirme que es usted
        </h2>
        <p className="text-sm text-muted-foreground">
          Esta acción es delicada. Después de confirmar no se lo volveremos a pedir durante 15 minutos.
        </p>
        <IdentityForm methods={methods} onCancel={onCancel} onConfirmed={onConfirmed} />
      </div>
    </dialog>
  );
}
