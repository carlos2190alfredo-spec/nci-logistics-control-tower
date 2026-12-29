import { describe, expect, it } from "vitest";
import { readCappedBody } from "@/lib/server/http-security";

/** Un cuerpo por trozos, sin `Content-Length`. */
function chunked(chunks: number, bytes: number, state = { sent: 0, cancelled: false }) {
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.sent === chunks) return controller.close();
      state.sent += 1;
      controller.enqueue(new Uint8Array(bytes));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const request = new Request("http://localhost/x", { method: "POST", body, duplex: "half" } as RequestInit);
  return { request, state };
}

describe("readCappedBody", () => {
  it("devuelve el cuerpo entero si cabe", async () => {
    const { request } = chunked(3, 10);
    expect(request.headers.get("content-length")).toBeNull();
    expect((await readCappedBody(request, 30))?.size).toBe(30);
  });

  it("deja de leer al pasar el tope, sin fiarse de la cabecera", async () => {
    const { request, state } = chunked(1_000, 10);
    expect(await readCappedBody(request, 25)).toBeNull();
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(10);
  });

  it("rechaza sin leer lo que ya declara pasarse", async () => {
    const request = new Request("http://localhost/x", { method: "POST", headers: { "content-length": "100" }, body: "a" });
    expect(await readCappedBody(request, 10)).toBeNull();
  });

  it("sin cuerpo devuelve uno vacío", async () => {
    expect((await readCappedBody(new Request("http://localhost/x"), 10))?.size).toBe(0);
  });
});
