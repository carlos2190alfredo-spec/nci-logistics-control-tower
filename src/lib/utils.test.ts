import { describe, expect, it } from "vitest";
import { formatCalendarDate, formatDate, formatDateShort, formatDay, formatTime, sentence } from "./utils";

// 2026-11-13 09:18 UTC = 04:18 en Panamá (UTC−5, sin horario de verano).
const instant = new Date("2026-11-13T09:18:00Z");

describe("formato de fechas de la interfaz", () => {
  it("formatDate escribe el día primero y el mes en letras, en hora de Panamá", () => {
    const text = formatDate(instant);
    expect(text).toMatch(/^13 nov\.? 2026, 4:18/);
    expect(text).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{2,4}/);
  });

  it("formatDate cruza la medianoche de Panamá, no la de UTC", () => {
    // 2026-12-06 03:30 UTC es todavía el 5 de diciembre a las 22:30 en Panamá.
    expect(formatDate(new Date("2026-12-06T03:30:00Z"))).toMatch(/^5 dic\.? 2026, 10:30/);
  });

  it("formatDay solo trae la fecha, también en hora de Panamá", () => {
    expect(formatDay(new Date("2026-12-06T03:30:00Z"))).toMatch(/^5 dic\.? 2026$/);
  });

  it("los formatos devuelven un texto fijo cuando falta la fecha", () => {
    expect(formatDate(null)).toBe("Sin fecha");
    expect(formatDay(undefined)).toBe("Sin fecha");
    expect(formatDateShort(null)).toBe("Sin fecha");
    expect(formatCalendarDate(null)).toBe("Sin fecha");
    expect(formatTime(null)).toBe("");
  });
});

describe("sentence", () => {
  it("no duplica el punto cuando el texto termina en una hora", () => {
    expect(sentence(`Fecha programada: ${formatDate(instant)}`)).not.toContain("..");
    expect(sentence("Fecha programada: 13 nov 2026")).toBe("Fecha programada: 13 nov 2026.");
  });
});
