import { describe, expect, it, vi } from "vitest";
import { createCoalescer } from "./coalesce";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("createCoalescer", () => {
  it("lo pedido mientras corre se hace al terminar, una sola vez y sin solaparse", async () => {
    const run = createCoalescer();
    const gates = [gate(), gate()];
    let started = 0;
    let active = 0;
    let maxActive = 0;
    const task = async () => {
      const current = gates[started++];
      maxActive = Math.max(maxActive, ++active);
      await current.promise;
      active--;
    };

    const first = run(task);
    const second = run(task);
    let done = false;
    const third = run(task).then(() => {
      done = true;
    });
    expect(started).toBe(1);

    gates[0].open();
    await vi.waitFor(() => expect(started).toBe(2));
    expect(done).toBe(false);

    gates[1].open();
    await Promise.all([first, second, third]);
    expect(started).toBe(2);
    expect(maxActive).toBe(1);
  });

  it("después de un fallo, la siguiente petición vuelve a correr", async () => {
    const run = createCoalescer();
    await expect(run(async () => Promise.reject(new Error("sin almacén")))).rejects.toThrow("sin almacén");
    let ran = false;
    await run(async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
});
