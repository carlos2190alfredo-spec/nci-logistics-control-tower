// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/button";
import { mount, settle, typeInto, unmountAll } from "@/components/ui/dom-test-utils";
import { Field } from "@/components/ui/field";
import { GENERIC_ACTION_ERROR_MESSAGE, type FormAction } from "@/components/ui/form-submit";
import { el as h } from "@/components/ui/test-element";
import { actionError, actionOk } from "@/lib/server/action-result";

afterEach(unmountAll);

const reasonForm = (action: FormAction) =>
  h(
    ActionForm,
    { action, className: "grid gap-2" },
    h(Field, { key: "reason", label: "Motivo", name: "reason" }),
    h(SubmitButton, { key: "submit" }, "Enviar"),
  );

async function submitWith(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>('input[name="reason"]')!;
  await typeInto(input, value);
  await act(async () => {
    container.querySelector("form")!.requestSubmit();
  });
  await settle();
  return input;
}

// CR-02 (ADR-065): el motivo escrito no se pierde cuando la acción rechaza el envío.
describe("ActionForm", () => {
  it("un rechazo conserva lo escrito y muestra el motivo", async () => {
    const { container } = await mount(reasonForm(async () => actionError("El conductor ya tiene otro viaje.")));
    const input = await submitWith(container, "cliente pidió cambiar la hora");

    expect(input.value).toBe("cliente pidió cambiar la hora");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("El conductor ya tiene otro viaje.");
  });

  it("un fallo inesperado avisa en el propio formulario, sin borrar ni ir a la página de error", async () => {
    const action = vi.fn<FormAction>(async () => {
      throw new Error("conexión perdida");
    });
    const { container } = await mount(reasonForm(action));
    const input = await submitWith(container, "avería en ruta");

    expect(input.value).toBe("avería en ruta");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(GENERIC_ACTION_ERROR_MESSAGE);
  });

  it("un éxito muestra el mensaje", async () => {
    const { container } = await mount(reasonForm(async () => actionOk("Guardado.")));
    await submitWith(container, "todo bien");
    expect(container.textContent).toContain("Guardado.");
  });
});
