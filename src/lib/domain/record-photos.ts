/**
 * Fotos de un contenedor o de una carga peligrosa (bloque E). La tabla de archivos no tiene columna de clase, así que
 * la clase va delante del nombre guardado (`eir__foto.jpg`); `safeFilename` conserva los guiones bajos.
 */
export const PHOTO_KINDS = {
  container: [
    { value: "eir", label: "EIR" },
    { value: "albaran", label: "Albarán" },
    { value: "foto", label: "Otra foto" },
  ],
  hazmat: [
    { value: "hds", label: "Hoja de seguridad" },
    { value: "foto", label: "Otra foto" },
  ],
} as const;

export type PhotoRecordType = keyof typeof PHOTO_KINDS;

/** Tope de fotos por contenedor o carga (sin contar las rechazadas por el antivirus). */
export const MAX_PHOTOS_PER_RECORD = 12;

const PREFIX = /^(eir|albaran|foto|hds)__/;

/** ¿La clase elegida vale para este tipo de registro? */
export function isPhotoKind(type: PhotoRecordType, kind: string): boolean {
  return PHOTO_KINDS[type].some((option) => option.value === kind);
}

export function photoFilename(kind: string, filename: string): string {
  return `${kind}__${filename}`;
}

export function photoKindLabel(filename: string): string {
  const kind = PREFIX.exec(filename)?.[1];
  if (kind === "eir") return "EIR";
  if (kind === "albaran") return "Albarán";
  if (kind === "hds") return "Hoja de seguridad";
  return "Foto";
}

/** Nombre del archivo tal como lo subió la persona (sin la clase). */
export function photoDisplayName(filename: string): string {
  return filename.replace(PREFIX, "");
}
