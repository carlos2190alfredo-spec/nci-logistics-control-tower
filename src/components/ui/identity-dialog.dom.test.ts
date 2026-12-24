// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubmitButton } from "@/components/ui/button";
import { mount, settle, typeInto, unmountAll } from "@/components/ui/dom-test-utils";
// `ServerForm` la carga en diferido: aquí se deja ya cargada, o con la máquina ocupada las esperas se quedan cortas.
import "@/components/ui/identity-dialog";
import { Field } from "@/components/ui/field";
import type { FormAction } from "@/components/ui/form-submit";
import { ServerForm } from "@/components/ui/server-form";
import { el as h } from "@/components/ui/test-element";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";

/** SEG-08: la ventana de confirmar identidad y el reenvío. El rechazo real lo prueba el servidor. */
const mocks = vi.hoisted(() => ({
  confirm: vi.fn<(previous: unknown, data: FormData) => Promise<{ ok: true } | { error: string }>>(),
}));
vi.mock("@/lib/server/mfa-actions", () => ({ requireRecentMfaOrPasswordAction: mocks.confirm }));
vi.mock("@/lib/server/passkey-actions", () => ({ beginPasskeyReauthAction: vi.fn(), finishPasskeyReauthAction: vi.fn() }));
vi.mock("@simplewebauthn/browser", () => ({ startAuthentication: vi.fn() }));

afterEach(async () => {
  await unmountAll();
  mocks.confirm.mockReset();
});

const refusal = (mfa: boolean, passkey = false): ActionResult => ({
  status: "error",
  message: "Por seguridad, confirme que es usted antes de continuar.",
  reauth: { mfa, passkey },
});

async function until(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i += 1) await settle();
}

async function open(action: FormAction) {
  const { container } = await mount(
    h(ServerForm, { action }, h(Field, { key: "name", label: "Motivo", name: "reason" }), h(SubmitButton, { key: "go" }, "Anular")),
  );
  const [form] = container.querySelectorAll("form");
  await typeInto(container.querySelector<HTMLInputElement>('input[name="reason"]')!, "Factura equivocada");
  await act(async () => form.requestSubmit());
  await until(() => container.querySelector("dialog input") !== null);
  return { container, form };
}

const button = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent?.includes(label));

describe("ServerForm: acción delicada", () => {
  it("pide el código y, confirmado, repite el envío con los mismos datos", async () => {
    let confirmed = false;
    const action = vi.fn<FormAction>(async () => (confirmed ? actionOk("Anulado.") : refusal(true)));
    mocks.confirm.mockImplementation(async () => {
      confirmed = true;
      return { ok: true };
    });
    const { container } = await open(action);

    expect(container.querySelector("dialog")!.textContent).toContain("Confirme que es usted");
    expect(button(container, "Usar huella o llave")).toBeUndefined();
    const code = container.querySelector<HTMLInputElement>('dialog input[name="code"]')!;
    await typeInto(code, "123456");
    await act(async () => code.form!.requestSubmit());
    await until(() => action.mock.calls.length === 2 && container.textContent!.includes("Anulado."));

    expect(mocks.confirm.mock.calls[0][1].get("code")).toBe("123456");
    expect(action.mock.calls[1][1].get("reason")).toBe("Factura equivocada");
    expect(container.querySelector("dialog")).toBeNull();
  });

  it("sin segundo factor pide la contraseña, y un error se queda en la ventana", async () => {
    const action = vi.fn<FormAction>(async () => refusal(false));
    mocks.confirm.mockResolvedValue({ error: "Contraseña incorrecta." });
    const { container } = await open(action);

    const password = container.querySelector<HTMLInputElement>('dialog input[name="password"]')!;
    await typeInto(password, "no-es-esta");
    await act(async () => password.form!.requestSubmit());
    await until(() => container.querySelector("dialog")!.textContent!.includes("Contraseña incorrecta."));

    expect(container.querySelector("dialog")!.textContent).toContain("Contraseña incorrecta.");
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("al cancelar no se repite nada y se avisa de que no hubo cambio", async () => {
    const action = vi.fn<FormAction>(async () => refusal(true, true));
    const { container } = await open(action);

    expect(button(container, "Usar huella o llave")).toBeDefined();
    await act(async () => button(container, "Cancelar")!.click());

    expect(container.querySelector("dialog")).toBeNull();
    expect(container.textContent).toContain("No se hizo el cambio");
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("un error normal no abre la ventana", async () => {
    const action = vi.fn<FormAction>(async () => actionError("Escriba el motivo."));
    const { container, form } = await open(action);
    expect(container.querySelector("dialog")).toBeNull();
    expect(form.textContent).toContain("Escriba el motivo.");
  });
});
