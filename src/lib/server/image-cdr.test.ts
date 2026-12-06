import { crc32 } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  CDR_MAX_INPUT_PIXELS,
  CDR_MAX_SIDE_PX,
  CDR_RELEASE_ENV,
  ImageCdrError,
  isCdrImageMime,
  isCdrReleaseEnabled,
  reencodeImage,
  reencodeUploadedImage,
} from "./image-cdr";

const SECRET = "SECRETO-GPS-9.0012-79.5";

function solid(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 60, b: 30 } } });
}

/** Inserta un fragmento tEXt antes de IEND (los PNG admiten texto arbitrario que ningún visor muestra). */
function pngWithTextChunk(png: Buffer, text: string): Buffer {
  const iend = png.length - 12;
  const data = Buffer.from(`Comment\0${text}`, "latin1");
  const type = Buffer.from("tEXt", "latin1");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([png.subarray(0, iend), length, type, data, crc, png.subarray(iend)]);
}

describe("reencodeImage (ADR-054)", () => {
  it("quita EXIF (incluido un texto tipo GPS) de un JPEG y devuelve un JPEG válido", async () => {
    const input = await solid(64, 48).jpeg().withExif({ IFD0: { ImageDescription: SECRET } }).toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    expect(input.includes(SECRET)).toBe(true);

    const out = await reencodeImage(input, "image/jpeg");
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(out.buffer.includes(SECRET)).toBe(false);
    expect(out.mimeType).toBe("image/jpeg");
    expect(out.engine).toMatch(/^sharp-0\.\d+\.\d+\/vips-/);
  });

  it("descarta bytes pegados después del final de la imagen (archivo políglota)", async () => {
    const jpeg = await solid(32, 32).jpeg().toBuffer();
    const payload = Buffer.from("PK\u0003\u0004<?php system($_GET['c']); ?>EVIL-PAYLOAD", "latin1");
    const polyglot = Buffer.concat([jpeg, payload]);

    const out = await reencodeImage(polyglot, "image/jpeg");
    expect(out.buffer.includes(Buffer.from("EVIL-PAYLOAD"))).toBe(false);
    expect(out.buffer.includes(Buffer.from("<?php"))).toBe(false);
    expect(out.buffer.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  });

  it("quita los fragmentos de texto de un PNG", async () => {
    const png = pngWithTextChunk(await solid(16, 16).png().toBuffer(), SECRET);
    expect(png.includes(SECRET)).toBe(true);

    const out = await reencodeImage(png, "image/png");
    expect((await sharp(out.buffer).metadata()).format).toBe("png");
    expect(out.buffer.includes(SECRET)).toBe(false);
  });

  it("reconstruye WebP en WebP", async () => {
    const webp = await solid(20, 20).webp().toBuffer();
    const out = await reencodeImage(webp, "image/webp");
    expect((await sharp(out.buffer).metadata()).format).toBe("webp");
  });

  it("aplica la orientación del EXIF a los píxeles (la foto no queda girada al perder el EXIF)", async () => {
    const rotated = await solid(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const out = await reencodeImage(rotated, "image/jpeg");
    expect({ width: out.width, height: out.height }).toEqual({ width: 20, height: 40 });
    expect((await sharp(out.buffer).metadata()).orientation).toBeUndefined();
  });

  it("acota el lado mayor a 4096 px sin agrandar las pequeñas", async () => {
    const wide = await solid(5000, 100).png().toBuffer();
    const out = await reencodeImage(wide, "image/png");
    expect(out.width).toBe(CDR_MAX_SIDE_PX);
    expect(out.height).toBe(82);

    const small = await reencodeImage(await solid(10, 8).png().toBuffer(), "image/png");
    expect({ width: small.width, height: small.height }).toEqual({ width: 10, height: 8 });
  });

  it("rechaza más de 16 MP (bomba de descompresión) sin decodificarla, y acepta justo el límite", async () => {
    const over = await solid(8001, 2000).png({ compressionLevel: 9 }).toBuffer();
    await expect(reencodeImage(over, "image/png")).rejects.toMatchObject({ code: "TOO_LARGE" });
    const limit = await solid(8000, 2000).png({ compressionLevel: 9 }).toBuffer();
    expect(CDR_MAX_INPUT_PIXELS).toBe(16_000_000);
    await expect(reencodeImage(limit, "image/png")).resolves.toMatchObject({ width: CDR_MAX_SIDE_PX });
  });

  it("quita el perfil ICC", async () => {
    const withIcc = await solid(16, 16).withIccProfile("p3").jpeg().toBuffer();
    expect((await sharp(withIcc).metadata()).icc).toBeDefined();
    const out = await reencodeImage(withIcc, "image/jpeg");
    expect((await sharp(out.buffer).metadata()).icc).toBeUndefined();
  });

  it("de una animación conserva solo el primer cuadro", async () => {
    const red = await solid(8, 8).png().toBuffer();
    const blue = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#0000ff" } }).png().toBuffer();
    const animated = await sharp([red, blue], { join: { animated: true } }).webp({ loop: 0 }).toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    const out = await reencodeImage(animated, "image/webp");
    const meta = await sharp(out.buffer).metadata();
    expect(meta.pages ?? 1).toBe(1);
    expect({ width: out.width, height: out.height }).toEqual({ width: 8, height: 8 });
  });

  it("rechaza basura con cabecera de JPEG y un JPEG truncado a la mitad", async () => {
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4096, 0x41)]);
    await expect(reencodeImage(garbage, "image/jpeg")).rejects.toBeInstanceOf(ImageCdrError);
    await expect(reencodeImage(garbage, "image/jpeg")).rejects.toMatchObject({ code: "UNDECODABLE" });

    const png = await solid(64, 64).png().toBuffer();
    await expect(reencodeImage(png.subarray(0, 40), "image/png")).rejects.toMatchObject({ code: "UNDECODABLE" });
  });

  it("el contenido debe ser del formato validado: un PNG declarado como JPEG o un SVG no se decodifican", async () => {
    const png = await solid(8, 8).png().toBuffer();
    await expect(reencodeImage(png, "image/jpeg")).rejects.toMatchObject({ code: "UNDECODABLE" });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
    await expect(reencodeImage(svg, "image/png")).rejects.toMatchObject({ code: "UNDECODABLE" });
  });

  it("rechaza un PNG con CRC inválido (archivo alterado o corrupto)", async () => {
    const badCrc = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lr6N9wAAAABJRU5ErkJggg==",
      "base64",
    );
    await expect(reencodeImage(badCrc, "image/png")).rejects.toMatchObject({ code: "UNDECODABLE" });
  });

  it("no acepta tipos que no son imagen", async () => {
    await expect(reencodeImage(Buffer.from("%PDF-1.7"), "application/pdf")).rejects.toMatchObject({ code: "UNDECODABLE" });
    expect(isCdrImageMime("application/pdf")).toBe(false);
    expect(isCdrImageMime("image/png")).toBe(true);
  });
});

describe("reencodeUploadedImage", () => {
  it("devuelve null para PDF (no se reconstruye) y la imagen reconstruida para fotos", async () => {
    expect(await reencodeUploadedImage(Buffer.from("%PDF-1.7 ..."), "application/pdf")).toBeNull();
    const out = await reencodeUploadedImage(await solid(8, 8).jpeg().toBuffer(), "image/jpeg");
    expect(out?.mimeType).toBe("image/jpeg");
  });

  it("propaga UNDECODABLE para que la subida se rechace", async () => {
    await expect(reencodeUploadedImage(Buffer.alloc(100, 1), "image/png")).rejects.toMatchObject({ code: "UNDECODABLE" });
  });
});

describe("isCdrReleaseEnabled (interruptor, apagado por defecto)", () => {
  it("solo el texto exacto true lo enciende", () => {
    expect(isCdrReleaseEnabled({})).toBe(false);
    expect(isCdrReleaseEnabled({ [CDR_RELEASE_ENV]: "" })).toBe(false);
    expect(isCdrReleaseEnabled({ [CDR_RELEASE_ENV]: "1" })).toBe(false);
    expect(isCdrReleaseEnabled({ [CDR_RELEASE_ENV]: "TRUE" })).toBe(false);
    expect(isCdrReleaseEnabled({ [CDR_RELEASE_ENV]: "true " })).toBe(false);
    expect(isCdrReleaseEnabled({ [CDR_RELEASE_ENV]: "true" })).toBe(true);
  });
});

describe("sharp no disponible en el servidor", () => {
  it("la subida conserva el original (null) y la reconstrucción lanza UNAVAILABLE", async () => {
    vi.resetModules();
    vi.doMock("sharp", () => {
      throw new Error("Could not load the sharp module using the linux-x64 runtime");
    });
    try {
      const fresh = await import("./image-cdr");
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
      expect(await fresh.reencodeUploadedImage(jpeg, "image/jpeg")).toBeNull();
      await expect(fresh.reencodeImage(jpeg, "image/jpeg")).rejects.toMatchObject({ code: "UNAVAILABLE" });
    } finally {
      vi.doUnmock("sharp");
      vi.resetModules();
    }
  });
});
