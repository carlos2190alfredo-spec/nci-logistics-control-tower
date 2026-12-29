import { describe, expect, it } from "vitest";
import { isPhotoKind, photoDisplayName, photoFilename, photoKindLabel } from "@/lib/domain/record-photos";

describe("clase de una foto de contenedor o carga", () => {
  it("se guarda delante del nombre y se lee de vuelta", () => {
    const stored = photoFilename("albaran", "entrega.jpg");
    expect(photoKindLabel(stored)).toBe("Albarán");
    expect(photoDisplayName(stored)).toBe("entrega.jpg");
  });

  it("solo cuenta la primera marca: un nombre que empieza como otra clase no la cambia", () => {
    const stored = photoFilename("foto", "eir__x.jpg");
    expect(photoKindLabel(stored)).toBe("Foto");
    expect(photoDisplayName(stored)).toBe("eir__x.jpg");
  });

  it("un archivo sin marca es una foto", () => {
    expect(photoKindLabel("antigua.png")).toBe("Foto");
  });

  it("cada tipo de registro admite sus clases", () => {
    expect(isPhotoKind("container", "eir")).toBe(true);
    expect(isPhotoKind("container", "hds")).toBe(false);
    expect(isPhotoKind("hazmat", "hds")).toBe(true);
    expect(isPhotoKind("hazmat", "eir")).toBe(false);
  });
});
