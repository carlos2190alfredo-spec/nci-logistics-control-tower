/**
 * ¿La firma tiene trazos? (COD-04). Hasta ahora cualquier PNG de 200 bytes o más contaba como «firma válida», y el
 * recuadro se pintaba solo con un sello de fecha: se podía emitir un POD sin que nadie firmara. Aquí se decodifica el
 * PNG y se cuentan los píxeles oscuros; un recuadro en blanco (o con solo texto tenue) no pasa.
 */

export const SIGNATURE_MAX_BYTES = 400_000;
export const SIGNATURE_MAX_PIXELS = 1_000_000;
/** Píxeles claramente oscuros (trazo del lápiz #10233b) a partir de los cuales hay firma. Un toque corto ya los supera. */
export const SIGNATURE_MIN_INK_PIXELS = 40;
const DARK_THRESHOLD = 110;

/** Cuenta píxeles oscuros de un buffer en escala de grises (1 canal). Pura, para probarla sin sharp. */
export function countInkPixels(
  gray: Uint8Array,
  threshold = DARK_THRESHOLD,
): number {
  let count = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i] < threshold) count++;
  return count;
}

type SharpModule = typeof import("sharp").default;
let sharpModule: Promise<SharpModule> | null = null;
function loadSharp(): Promise<SharpModule> {
  sharpModule ??= import("sharp").then((mod) => {
    const loaded = ((mod as unknown as { default?: SharpModule }).default ??
      (mod as unknown)) as SharpModule;
    loaded.cache(false);
    return loaded;
  });
  return sharpModule;
}

/** Falso si no es un PNG decodificable, si es demasiado grande o si no tiene trazos. Nunca lanza. */
export async function signatureHasInk(dataUrl: string): Promise<boolean> {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return false;
  const buffer = Buffer.from(match[1], "base64");
  if (buffer.byteLength > SIGNATURE_MAX_BYTES) return false;
  try {
    const sharp = await loadSharp();
    const { data } = await sharp(buffer, {
      limitInputPixels: SIGNATURE_MAX_PIXELS,
    })
      .flatten({ background: "#ffffff" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return countInkPixels(data) >= SIGNATURE_MIN_INK_PIXELS;
  } catch {
    return false;
  }
}

/**
 * Vuelve a codificar una firma guardada antes de meterla en un PDF. pdfkit descomprime el PNG de forma asíncrona:
 * con datos dañados lanzaba fuera de todo `try` y la aprobación quedaba colgada. `null` si no se puede leer.
 *
 * Devuelve un data URL, no un `Buffer`: `pdfkit.standalone` trae su propio `Buffer`, no reconoce el de Node, lo toma
 * por una ruta de archivo y el comprobante salía sin firma.
 */
export async function cleanSignaturePng(dataUrl: string): Promise<string | null> {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  try {
    const sharp = await loadSharp();
    const png = await sharp(Buffer.from(match[1], "base64"), { limitInputPixels: SIGNATURE_MAX_PIXELS * 4 }).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}
