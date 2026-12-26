/** Cómo se muestra un recurso al asignarlo: el código y, al lado, lo que permite reconocerlo (ADR-082). */
export function assetLabel(code: string, ...details: (string | null | undefined)[]): string {
  const extra = details
    .map((detail) => detail?.trim())
    .filter((detail): detail is string => Boolean(detail) && detail!.toLowerCase() !== code.trim().toLowerCase());
  return [code, ...extra].join(" · ");
}
