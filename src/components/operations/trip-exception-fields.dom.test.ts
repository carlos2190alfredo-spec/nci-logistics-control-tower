// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TripExceptionFields } from "@/components/operations/trip-exception-fields";
import { ActionForm } from "@/components/ui/action-form";
import { mount, settle, typeInto, unmountAll } from "@/components/ui/dom-test-utils";
import type { FormAction } from "@/components/ui/form-submit";
import { el as h } from "@/components/ui/test-element";
import { actionOk } from "@/lib/server/action-result";

afterEach(unmountAll);

const options = [
  { value: "DELIVERY_FAILED", label: "Registrar entrega fallida" },
  { value: "CANCELLED", label: "Cancelar servicio" },
];
const render = (action: FormAction) =>
  mount(h(ActionForm, { action, className: "grid gap-2" }, h(TripExceptionFields, { options, reference: "TRP-7" })));
const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent === name);
const click = async (element: HTMLElement) => {
  await act(async () => element.click());
  await settle();
};
async function choose(container: HTMLElement, value: string) {
  const select = container.querySelector("select")!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

// UI-08 (ADR-065): cancelar un viaje pide confirmación; las demás excepciones no.
describe("TripExceptionFields", () => {
  it("cancelar no envía al primer toque: pregunta, y solo «Sí» envía con el motivo", async () => {
    const action = vi.fn<FormAction>(async () => actionOk("Hecho."));
    const { container } = await render(action);
    await choose(container, "CANCELLED");
    await typeInto(container.querySelector("textarea")!, "El cliente canceló la carga");

    await click(button(container, "Aplicar excepción")!);
    expect(action).not.toHaveBeenCalled();
    expect(container.textContent).toContain("¿Cancelar el servicio TRP-7?");

    await click(button(container, "Sí, cancelar el servicio")!);
    expect(action).toHaveBeenCalledTimes(1);
    const data = action.mock.calls[0][1] as FormData;
    expect([data.get("nextStatus"), data.get("reason")]).toEqual(["CANCELLED", "El cliente canceló la carga"]);
  });

  it("otra excepción se envía directamente", async () => {
    const action = vi.fn<FormAction>(async () => actionOk("Hecho."));
    const { container } = await render(action);
    await typeInto(container.querySelector("textarea")!, "Receptor ausente en bodega");
    await click(button(container, "Aplicar excepción")!);
    expect(action).toHaveBeenCalledTimes(1);
  });
});
