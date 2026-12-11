import { describe, expect, it } from "vitest";
import {
  initialSupportMail,
  isUnconfiguredSupportMail,
  isValidSupportMail,
  operationsMailRecipient,
} from "./support-mail-rules";

describe("correo de soporte (INT-11)", () => {
  it("el valor de relleno y el respaldo cuentan como sin configurar", () => {
    for (const v of [
      "soporte@nci.local",
      " SOPORTE@NCI.LOCAL ",
      "operaciones@nci.local",
      "",
      "  ",
      null,
      undefined,
    ]) {
      expect(isUnconfiguredSupportMail(v)).toBe(true);
      expect(operationsMailRecipient(v)).toBeNull();
    }
  });

  it("una dirección real es el destinatario", () => {
    expect(operationsMailRecipient(" ops@transportes.pa ")).toBe(
      "ops@transportes.pa",
    );
    expect(isUnconfiguredSupportMail("soporte@demo.nci.local")).toBe(false);
  });

  it("valida lo que escribe una persona", () => {
    expect(isValidSupportMail("ops@transportes.pa")).toBe(true);
    for (const bad of [
      "",
      "ops",
      "ops@",
      "a b@c.pa",
      "a@b",
      "x@nci.local".padEnd(300, "x"),
      "soporte@nci.local",
      "a@b.c,d@e.pa",
    ]) {
      expect(isValidSupportMail(bad)).toBe(false);
    }
  });

  it("una empresa nueva usa el correo de contacto o, si no, el del propietario", () => {
    expect(
      initialSupportMail({
        contactEmail: "Contacto@Empresa.PA",
        ownerEmail: "dueno@empresa.pa",
      }),
    ).toBe("contacto@empresa.pa");
    expect(
      initialSupportMail({
        contactEmail: "",
        ownerEmail: " Dueno@Empresa.pa ",
      }),
    ).toBe("dueno@empresa.pa");
    expect(
      initialSupportMail({
        contactEmail: "basura",
        ownerEmail: "dueno@empresa.pa",
      }),
    ).toBe("dueno@empresa.pa");
    expect(
      initialSupportMail({
        contactEmail: "soporte@nci.local",
        ownerEmail: "dueno@empresa.pa",
      }),
    ).toBe("dueno@empresa.pa");
  });
});
