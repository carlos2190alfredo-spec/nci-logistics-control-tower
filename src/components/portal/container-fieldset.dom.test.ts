// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ContainerFieldset } from "@/components/portal/container-fieldset";
import { mount, unmountAll } from "@/components/ui/dom-test-utils";
import { el as h } from "@/components/ui/test-element";

afterEach(unmountAll);

describe("ContainerFieldset", () => {
  it("no exige los datos del contenedor cuando el servicio elegido no los pide", async () => {
    const { container } = await mount(
      h(
        "form",
        {},
        h(
          "select",
          { name: "serviceTypeId" },
          h("option", { value: "seco" }, "Carga general"),
          h("option", { value: "cont", "data-container": true }, "Contenedor"),
        ),
        h(ContainerFieldset, {}, h("input", { name: "containerNumber", required: true })),
      ),
    );
    const form = container.querySelector("form")!;
    const select = container.querySelector("select")!;
    const fieldset = container.querySelector("fieldset")!;
    // Carga general: el campo oculto y vacío no impide enviar.
    expect(fieldset.disabled).toBe(true);
    expect(form.checkValidity()).toBe(true);

    await act(async () => {
      select.value = "cont";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(fieldset.disabled).toBe(false);
    expect(form.checkValidity()).toBe(false);
  });
});
