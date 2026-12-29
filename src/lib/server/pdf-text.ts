import { inflateSync } from "node:zlib";

/**
 * Texto visible de un PDF de pdfkit con las fuentes estándar (cadenas hexadecimales WinAnsi dentro de flujos
 * comprimidos). Cada operación de texto queda en una línea.
 */
export function pdfText(pdf: Buffer): string {
  const source = pdf.toString("latin1");
  const lines: string[] = [];
  // pdfkit cierra cada flujo con «\n»: admitir «\r\n» se comía el último byte comprimido cuando era un 0x0D (1 de 256).
  for (const match of source.matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(match[1], "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const op of body.matchAll(/\[((?:<[0-9a-fA-F]*>|-?[\d.]+|\s)*)\]\s*TJ/g)) {
      lines.push([...op[1].matchAll(/<([0-9a-fA-F]*)>/g)].map((hex) => Buffer.from(hex[1], "hex").toString("latin1")).join(""));
    }
  }
  return lines.join("\n");
}
