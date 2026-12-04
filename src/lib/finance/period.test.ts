import { describe, expect, it } from "vitest";
import { MAX_CUSTOM_RANGE_DAYS, periodInputFrom, periodSearchParams, resolvePeriod } from "./period";

// 2026-12-04 12:00 en Panamá (UTC-5) = 17:00Z.
const NOW = new Date("2026-12-04T17:00:00Z");

describe("resolvePeriod", () => {
  it("sin periodo, vacío o «todo» no limita nada y no marca error", () => {
    for (const periodo of [undefined, null, "", "todo", "  "]) {
      expect(resolvePeriod({ periodo }, NOW)).toMatchObject({ key: "todo", from: null, toExclusive: null, fromDay: null, toDay: null });
      expect(resolvePeriod({ periodo }, NOW).error).toBeUndefined();
    }
  });

  it("una clave desconocida cae a todo el historial y lo avisa", () => {
    const period = resolvePeriod({ periodo: "ayer; DROP TABLE" }, NOW);
    expect(period).toMatchObject({ key: "todo", from: null, toExclusive: null });
    expect(period.error).toMatch(/no reconocido/i);
  });

  it("«este mes» va del día 1 al último día del mes en hora de Panamá", () => {
    const period = resolvePeriod({ periodo: "mes" }, NOW);
    expect(period).toMatchObject({ key: "mes", fromDay: "2026-12-01", toDay: "2026-12-31" });
    expect(period.from?.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(period.toExclusive?.toISOString()).toBe("2027-01-01T05:00:00.000Z");
    expect(period.label).toBe("Este mes (1 dic – 31 dic 2026)");
  });

  it("«mes anterior» cruza el cambio de año", () => {
    const january = resolvePeriod({ periodo: "mes_anterior" }, new Date("2027-01-15T17:00:00Z"));
    expect(january).toMatchObject({ fromDay: "2026-12-01", toDay: "2026-12-31" });
    expect(january.label).toBe("Mes anterior (1 dic – 31 dic 2026)");
    expect(resolvePeriod({ periodo: "mes_anterior" }, NOW)).toMatchObject({ fromDay: "2026-11-01", toDay: "2026-11-30" });
  });

  it("«últimos 30 días» incluye hoy y cuenta 30 días exactos", () => {
    const period = resolvePeriod({ periodo: "30d" }, NOW);
    expect(period).toMatchObject({ fromDay: "2026-11-05", toDay: "2026-12-04" });
    expect(period.from?.toISOString()).toBe("2026-11-05T05:00:00.000Z");
    expect(period.toExclusive?.toISOString()).toBe("2026-12-05T05:00:00.000Z");
    expect(((period.toExclusive!.getTime() - period.from!.getTime()) / 86_400_000)).toBe(30);
  });

  it("«últimos 90 días» y «este año»", () => {
    expect(resolvePeriod({ periodo: "90d" }, NOW)).toMatchObject({ fromDay: "2026-09-06", toDay: "2026-12-04" });
    const year = resolvePeriod({ periodo: "anio" }, NOW);
    expect(year).toMatchObject({ fromDay: "2026-01-01", toDay: "2026-12-31" });
    expect(year.from?.toISOString()).toBe("2026-01-01T05:00:00.000Z");
    expect(year.toExclusive?.toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });

  it("«hoy» es el de Panamá aunque en UTC ya sea otro día", () => {
    // 22:30 en Panamá del 4 = 03:30Z del 5: sigue siendo el día 4.
    expect(resolvePeriod({ periodo: "30d" }, new Date("2026-12-05T03:30:00Z")).toDay).toBe("2026-12-04");
    // Pasada la medianoche en Panamá ya es el 5.
    expect(resolvePeriod({ periodo: "30d" }, new Date("2026-12-05T05:30:00Z")).toDay).toBe("2026-12-05");
    // Fin de año: 23:30 del 31 en Panamá = 04:30Z del 1 de enero; el mes y el año siguen siendo los de diciembre.
    expect(resolvePeriod({ periodo: "mes" }, new Date("2027-01-01T04:30:00Z"))).toMatchObject({ fromDay: "2026-12-01", toDay: "2026-12-31" });
  });

  it("el rango personalizado incluye el último día completo", () => {
    const period = resolvePeriod({ periodo: "personalizado", desde: "2026-11-10", hasta: "2026-11-12" }, NOW);
    expect(period).toMatchObject({ key: "personalizado", fromDay: "2026-11-10", toDay: "2026-11-12", label: "10 nov – 12 nov 2026" });
    expect(period.from?.toISOString()).toBe("2026-11-10T05:00:00.000Z");
    expect(period.toExclusive?.toISOString()).toBe("2026-11-13T05:00:00.000Z");
    // Un solo día es válido y se escribe una sola vez.
    const oneDay = resolvePeriod({ periodo: "personalizado", desde: "2026-11-10", hasta: "2026-11-10" }, NOW);
    expect(oneDay.error).toBeUndefined();
    expect(oneDay.label).toBe("10 nov 2026");
    // Entre años el texto lleva los dos años.
    expect(resolvePeriod({ periodo: "personalizado", desde: "2025-12-20", hasta: "2026-01-05" }, NOW).label).toBe("20 dic 2025 – 5 ene 2026");
  });

  it("un rango personalizado inválido cae a todo el historial con un aviso claro", () => {
    const cases: [Record<string, string | undefined>, RegExp][] = [
      [{ desde: "2026-11-10" }, /las dos fechas/i],
      [{ hasta: "2026-11-10" }, /las dos fechas/i],
      [{ desde: "2026-02-31", hasta: "2026-03-05" }, /las dos fechas/i],
      [{ desde: "10/11/2026", hasta: "12/11/2026" }, /las dos fechas/i],
      [{ desde: "2026-11-20", hasta: "2026-11-10" }, /posterior/i],
      [{ desde: "0026-01-01", hasta: "2026-01-02" }, /las dos fechas/i],
      [{ desde: "1900-01-01", hasta: "2026-12-04" }, /demasiado largo/i],
    ];
    for (const [fields, message] of cases) {
      const period = resolvePeriod({ periodo: "personalizado", ...fields }, NOW);
      expect(period, JSON.stringify(fields)).toMatchObject({ key: "todo", from: null, toExclusive: null });
      expect(period.error).toMatch(message);
    }
    expect(MAX_CUSTOM_RANGE_DAYS).toBeGreaterThan(366);
  });

  it("año bisiesto: febrero de 2028 tiene 29 días y 2027 no tiene 29 de febrero", () => {
    const leapNow = new Date("2028-03-10T17:00:00Z");
    const previous = resolvePeriod({ periodo: "mes_anterior" }, leapNow);
    expect(previous).toMatchObject({ fromDay: "2028-02-01", toDay: "2028-02-29" });
    expect(previous.toExclusive?.toISOString()).toBe("2028-03-01T05:00:00.000Z");
    const feb = resolvePeriod({ periodo: "mes" }, new Date("2028-02-29T17:00:00Z"));
    expect(feb).toMatchObject({ fromDay: "2028-02-01", toDay: "2028-02-29" });
    const custom = resolvePeriod({ periodo: "personalizado", desde: "2028-02-29", hasta: "2028-02-29" }, NOW);
    expect(custom.error).toBeUndefined();
    expect(custom.toExclusive?.toISOString()).toBe("2028-03-01T05:00:00.000Z");
    expect(resolvePeriod({ periodo: "personalizado", desde: "2027-02-29", hasta: "2027-03-02" }, NOW).error).toMatch(/las dos fechas/i);
  });

  it("límites del rango personalizado: 3660 días exactos sí, 3661 no; el año 2998 es el último", () => {
    const start = new Date(Date.UTC(2026, 11, 4) - MAX_CUSTOM_RANGE_DAYS * 86_400_000).toISOString().slice(0, 10);
    const ok = resolvePeriod({ periodo: "personalizado", desde: start, hasta: "2026-12-04" }, NOW);
    expect(ok.error).toBeUndefined();
    const tooLong = new Date(Date.UTC(2026, 11, 4) - (MAX_CUSTOM_RANGE_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
    expect(resolvePeriod({ periodo: "personalizado", desde: tooLong, hasta: "2026-12-04" }, NOW).error).toMatch(/demasiado largo/i);
    expect(resolvePeriod({ periodo: "personalizado", desde: "2998-12-30", hasta: "2998-12-31" }, NOW).error).toBeUndefined();
    // 2999 queda fuera del calendario soportado y avisa con el mensaje de fechas (no uno engañoso).
    expect(resolvePeriod({ periodo: "personalizado", desde: "2999-12-30", hasta: "2999-12-31" }, NOW).error).toMatch(/las dos fechas/i);
  });

  it("las fechas sueltas se ignoran fuera del rango personalizado", () => {
    expect(resolvePeriod({ periodo: "mes", desde: "1999-01-01", hasta: "1999-01-02" }, NOW)).toMatchObject({ fromDay: "2026-12-01" });
  });
});

describe("periodSearchParams / periodInputFrom", () => {
  it("reproduce el periodo en la URL y no añade nada para «todo» ni para un rango roto", () => {
    expect(periodSearchParams(resolvePeriod({}, NOW))).toEqual({});
    expect(periodSearchParams(resolvePeriod({ periodo: "mes" }, NOW))).toEqual({ periodo: "mes" });
    expect(periodSearchParams(resolvePeriod({ periodo: "personalizado", desde: "2026-11-10", hasta: "2026-11-12" }, NOW))).toEqual({
      periodo: "personalizado",
      desde: "2026-11-10",
      hasta: "2026-11-12",
    });
    expect(periodSearchParams(resolvePeriod({ periodo: "personalizado", desde: "x", hasta: "y" }, NOW))).toEqual({});
  });

  it("toma el primer valor si el parámetro viene repetido", () => {
    expect(periodInputFrom({ periodo: ["mes", "anio"], desde: undefined, hasta: "2026-01-01" })).toEqual({ periodo: "mes", desde: null, hasta: "2026-01-01" });
  });
});
