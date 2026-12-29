import { logger } from "@/lib/server/logger";

/**
 * Desarme y reconstrucción (CDR) de imágenes subidas (ADR-054).
 *
 * La imagen se DECODIFICA a píxeles y se vuelve a codificar desde cero con sharp/libvips. Lo que no son píxeles
 * (metadatos EXIF/GPS, perfiles ICC, comentarios, fragmentos de texto PNG, bytes pegados después del final de la
 * imagen, segundos cuadros de una animación) no sobrevive: el archivo que se guarda lo escribió el servidor, no el
 * remitente. Una imagen que no se puede decodificar se rechaza.
 *
 * Qué NO hace: no analiza PDF (los PDF siguen dependiendo del antivirus) y no detecta un exploit dirigido al propio
 * decodificador de libvips; ese riesgo se acota con el límite de píxeles, una sola imagen por archivo y mantener sharp
 * actualizado.
 */

export const CDR_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type CdrImageMime = (typeof CDR_IMAGE_MIME_TYPES)[number];

/**
 * Límite de píxeles de ENTRADA (16 MP, p. ej. 4 000 × 4 000). La app del conductor nunca envía más de 2 048 px de lado
 * (`photo-compress.ts`) y el tope de 3 MB ya excluye casi cualquier foto mayor. Acota memoria y CPU frente a imágenes
 * diminutas que se descomprimen en cientos de MB («bombas» de descompresión).
 */
export const CDR_MAX_INPUT_PIXELS = 16_000_000;
/** Lado mayor de la imagen guardada. Una evidencia de entrega no necesita más; reduce peso y superficie. */
export const CDR_MAX_SIDE_PX = 4096;
const JPEG_QUALITY = 85;
const WEBP_QUALITY = 85;

/** Interruptor (apagado por defecto): liberar imágenes reconstruidas cuando el antivirus no responde. */
export const CDR_RELEASE_ENV = "IMAGE_CDR_RELEASE_WITHOUT_AV";

export function isCdrImageMime(mimeType: string): mimeType is CdrImageMime {
  return (CDR_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);
}

/** Solo el texto exacto `true` lo enciende: cualquier otro valor (vacío, «1», «TRUE ») lo deja apagado. */
export function isCdrReleaseEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[CDR_RELEASE_ENV] === "true";
}

export class ImageCdrError extends Error {
  /**
   * UNDECODABLE: la imagen está dañada o no es lo que dice ser. TOO_LARGE: supera `CDR_MAX_INPUT_PIXELS`.
   * UNAVAILABLE: sharp no cargó en este servidor.
   */
  constructor(
    readonly code: "UNDECODABLE" | "TOO_LARGE" | "UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "ImageCdrError";
  }
}

export type CdrResult = { buffer: Buffer; mimeType: CdrImageMime; width: number; height: number; engine: string };

// sharp 0.35 publica tipos ESM: la función vive en `default`; en ejecución `loadSharp` acepta ambas formas.
type SharpModule = typeof import("sharp").default;
let sharpModule: Promise<SharpModule> | null = null;

async function loadSharp(): Promise<SharpModule> {
  if (!sharpModule) {
    sharpModule = import("sharp")
      .then((mod) => {
        const loaded = ((mod as unknown as { default?: SharpModule }).default ?? (mod as unknown)) as SharpModule;
        // Sin caché de operaciones: cada subida es distinta y la caché solo retendría memoria entre peticiones.
        loaded.cache(false);
        return loaded;
      })
      .catch((error: unknown) => {
        sharpModule = null;
        throw error;
      });
  }
  try {
    return await sharpModule;
  } catch (error) {
    throw new ImageCdrError("UNAVAILABLE", `sharp no disponible: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
  }
}

const FORMAT_FOR_MIME: Record<CdrImageMime, "jpeg" | "png" | "webp"> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Decodifica y vuelve a codificar la imagen en su MISMO formato, orientada según su EXIF, sin metadatos y con el lado
 * mayor acotado a `maxSide` (por defecto `CDR_MAX_SIDE_PX`). Lanza `ImageCdrError` si no se puede decodificar o si sharp no está disponible.
 */
export async function reencodeImage(buffer: Buffer, mimeType: string, maxSide = CDR_MAX_SIDE_PX): Promise<CdrResult> {
  if (!isCdrImageMime(mimeType)) {
    throw new ImageCdrError("UNDECODABLE", `Tipo no admitido para reconstrucción: ${mimeType}`);
  }
  const sharp = await loadSharp();
  const format = FORMAT_FOR_MIME[mimeType];

  // Antes de decodificar: solo se lee la cabecera. El contenido debe ser del formato validado (así nunca llegan a los
  // decodificadores de SVG, TIFF, HEIF… que trae sharp, aunque el objeto de cuarentena se hubiera alterado) y sus
  // dimensiones deben caber en el límite.
  let header: { format?: string; width?: number; height?: number };
  try {
    header = await sharp(buffer).metadata();
  } catch (error) {
    throw new ImageCdrError(
      "UNDECODABLE",
      `No se pudo leer la cabecera: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`,
    );
  }
  if (header.format !== format) {
    throw new ImageCdrError("UNDECODABLE", `El contenido es ${header.format ?? "desconocido"}, no ${format}`);
  }
  if (!header.width || !header.height || header.width * header.height > CDR_MAX_INPUT_PIXELS) {
    throw new ImageCdrError("TOO_LARGE", `Imagen de ${header.width}×${header.height} px supera el límite`);
  }

  let output: { data: Buffer; info: { format: string; width: number; height: number } };
  try {
    // failOn "error": un archivo truncado o corrupto se rechaza en vez de «rellenarse». animated:false = solo el primer cuadro.
    let pipeline = sharp(buffer, { limitInputPixels: CDR_MAX_INPUT_PIXELS, failOn: "error", animated: false })
      .rotate()
      .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true });
    // Sin `.withMetadata()`/`.keepMetadata()`: sharp no copia EXIF, ICC, XMP ni comentarios al archivo nuevo.
    if (format === "jpeg") pipeline = pipeline.jpeg({ quality: JPEG_QUALITY });
    else if (format === "png") pipeline = pipeline.png({ compressionLevel: 9 });
    else pipeline = pipeline.webp({ quality: WEBP_QUALITY });
    output = await pipeline.toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw new ImageCdrError(
      "UNDECODABLE",
      `No se pudo decodificar la imagen: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`,
    );
  }

  if (output.info.format !== format) {
    throw new ImageCdrError("UNDECODABLE", `Formato inesperado tras reconstruir: ${output.info.format}`);
  }

  return {
    buffer: output.data,
    mimeType,
    width: output.info.width,
    height: output.info.height,
    engine: `sharp-${sharp.versions.sharp ?? "?"}/vips-${sharp.versions.vips}`,
  };
}

/**
 * Reconstrucción en la SUBIDA (siempre, con o sin interruptor): las imágenes que se guardan en cuarentena ya son las
 * reconstruidas, así el antivirus escanea y se publica el archivo limpio. Si sharp no cargó se conserva el
 * comportamiento anterior (se devuelve `null` y el llamador usa el original); la liberación sin antivirus vuelve a
 * reconstruir y, sin sharp, no libera nada.
 */
export async function reencodeUploadedImage(buffer: Buffer, mimeType: string): Promise<CdrResult | null> {
  if (!isCdrImageMime(mimeType)) return null;
  try {
    return await reencodeImage(buffer, mimeType);
  } catch (error) {
    if (error instanceof ImageCdrError && error.code === "UNAVAILABLE") {
      logger.error("image cdr unavailable at upload", { safeMessage: error.message });
      return null;
    }
    throw error;
  }
}

/**
 * Copia liviana para incrustar en un documento: reconstruida como cualquier subida, sobre fondo blanco y en JPEG
 * (pdfkit no admite WebP). Lanza `ImageCdrError` igual que `reencodeImage`.
 */
export async function toDocumentJpeg(buffer: Buffer, mimeType: string, maxSide: number): Promise<Buffer> {
  const clean = await reencodeImage(buffer, mimeType, maxSide);
  const sharp = await loadSharp();
  return sharp(clean.buffer).flatten({ background: "#ffffff" }).jpeg({ quality: 75 }).toBuffer();
}
