import { describe, expect, it } from "vitest";
import { getServerSnapshot, getSnapshot } from "@/lib/offline/store";

describe("cola sin señal como store externo", () => {
  it("repite la misma referencia mientras nada cambia (si no, React avisa de un posible bucle)", () => {
    expect(getServerSnapshot()).toBe(getServerSnapshot());
    expect(getServerSnapshot()).toEqual([]);
    expect(getSnapshot()).toBe(getSnapshot());
  });
});
