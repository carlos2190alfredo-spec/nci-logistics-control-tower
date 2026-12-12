import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { countInkPixels, signatureHasInk } from "./signature-ink";

async function png(
  draw: (raw: Buffer, w: number, h: number) => void,
): Promise<string> {
  const w = 360;
  const h = 120;
  const raw = Buffer.alloc(w * h * 3, 255);
  draw(raw, w, h);
  const out = await sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
  return `data:image/png;base64,${out.toString("base64")}`;
}
function dot(raw: Buffer, w: number, x: number, y: number, size: number) {
  for (let dy = 0; dy < size; dy++)
    for (let dx = 0; dx < size; dx++) {
      const i = ((y + dy) * w + (x + dx)) * 3;
      raw[i] = 16;
      raw[i + 1] = 35;
      raw[i + 2] = 59;
    }
}

describe("signatureHasInk (COD-04)", () => {
  it("cuenta solo píxeles oscuros", () => {
    expect(countInkPixels(Uint8Array.from([255, 200, 109, 0, 90]))).toBe(3);
  });
  it("un recuadro en blanco no es una firma", async () => {
    expect(await signatureHasInk(await png(() => undefined))).toBe(false);
  });
  it("un texto tenue de sello (gris claro) no es una firma", async () => {
    const stamp = await png((raw, w) => {
      for (let x = 8; x < 300; x++)
        for (let y = 110; y < 114; y++) {
          const i = (y * w + x) * 3;
          raw[i] = raw[i + 1] = raw[i + 2] = 148;
        }
    });
    expect(await signatureHasInk(stamp)).toBe(false);
  });
  it("un trazo real sí lo es", async () => {
    expect(
      await signatureHasInk(
        await png((raw, w) => {
          for (let x = 20; x < 120; x += 2) dot(raw, w, x, 40 + (x % 7), 4);
        }),
      ),
    ).toBe(true);
  });
  it("rechaza lo que no es un PNG, o no se decodifica", async () => {
    expect(await signatureHasInk("")).toBe(false);
    expect(
      await signatureHasInk("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="),
    ).toBe(false);
    expect(
      await signatureHasInk(
        `data:image/png;base64,${Buffer.alloc(300, 1).toString("base64")}`,
      ),
    ).toBe(false);
  });
});
