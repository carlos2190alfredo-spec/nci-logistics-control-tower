import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** UI-11: formas sin tilde que ya se colaron en textos visibles. Los comentarios no cuentan. */
const WRONG = [
  "Aun no", "aun se", "sincronizara", "sincronizaran", "automaticamente", "caduco\\.", "Proximo intento", "Respuesta invalida",
  "mas tarde", "todas las demas", "no esta (autorizado|asignado|configurado|definido)", "ya esta asignado", "todavia sin",
  "debera", "recibira", "enviara", "Se alcanzo", "Credenciales invalidas", "Datos invalidos", "de auditoria", "Auditoria reciente",
  "no solicito", "\\} solicito", "\\} envio", "conductor envio", "se solicito", "Error de envio", "\"Envio de", "segun necesidad",
  "segun el plan", "Modulos?( y| habilitados| desactivado)", "header: \"(Vehiculo|Operacion|Devolucion|Descripcion)", "\\? \"Si\" : \"No\"",
  "no (es|son) (una URL )?valid[ao]s?", "Sin firma valida", "estan (completos|desactivadas|inactivos|disponibles|sincronizando)",
  "Se creara", "se le enviara", "el correo no esta",
  "se cerraran", "Perdio su", "se mostrara", "aparecera aquí", "esta revisando",
  "Accesos rapidos", "recomendaciones automaticas", "generadas aun", "se encontro", "Tecnologia desarrollada",
];
const PATTERN = new RegExp(`(?<![\\p{L}_])(?:${WRONG.join("|")})(?![\\p{L}_])`, "u");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

describe("textos visibles con tildes", () => {
  it("no vuelve a aparecer ninguna de las formas sin tilde conocidas", () => {
    const offenders = sources(join(process.cwd(), "src")).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => {
          const text = line.trim();
          if (/^(\/\/|\*|\/\*|\{\/\*|import )/.test(text)) return [];
          return PATTERN.test(text.replace(/\s\/\/ .*$/, "")) ? [`${file.slice(process.cwd().length + 1)}:${index + 1}`] : [];
        }),
    );
    expect(offenders).toEqual([]);
  });
});
