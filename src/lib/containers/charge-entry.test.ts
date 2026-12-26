import { describe, expect, it } from "vitest";
import { REVENUE_CATEGORIES } from "@/lib/ui/finance";
import { containerChargeLabel } from "@/lib/ui/containers";
import { chargeEntry } from "./charge-entry";
import type { ContainerChargeType } from "@/generated/prisma";

describe("cargo de contenedor como línea del viaje (FIN-05)", () => {
  const types = Object.keys(containerChargeLabel) as ContainerChargeType[];

  it("lo cobrado es siempre una categoría de ingreso y lo pagado nunca", () => {
    for (const type of types) {
      expect(REVENUE_CATEGORIES).toContain(chargeEntry(type, "COBRO").category);
      expect(REVENUE_CATEGORIES).not.toContain(chargeEntry(type, "PAGO").category);
      expect(chargeEntry(type, "COBRO").kind).toBe("INGRESO");
      expect(chargeEntry(type, "PAGO").kind).toBe("COSTO");
    }
  });
});
