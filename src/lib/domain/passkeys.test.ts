import { describe, expect, it } from "vitest";
import { normalizePasskeyName, relyingParty } from "@/lib/domain/passkeys";

describe("llaves de acceso: reglas puras (ADR-074)", () => {
  it("el dominio y el origen salen de la URL configurada, sin ruta", () => {
    expect(relyingParty("http://localhost:3000")).toEqual({ rpID: "localhost", origin: "http://localhost:3000" });
    expect(relyingParty("https://app.ejemplo.com/base")).toEqual({ rpID: "app.ejemplo.com", origin: "https://app.ejemplo.com" });
  });

  it("el nombre se recorta y tiene entre 1 y 60 caracteres", () => {
    expect(normalizePasskeyName("  Huella   del teléfono ")).toBe("Huella del teléfono");
    expect(normalizePasskeyName("   ")).toBeNull();
    expect(normalizePasskeyName("x".repeat(61))).toBeNull();
    expect(normalizePasskeyName(null)).toBeNull();
  });
});
