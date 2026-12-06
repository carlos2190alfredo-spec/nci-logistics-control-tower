import { describe, expect, it } from "vitest";
import { escapeLikePattern, normalizeSearchQuery, SEARCH_MAX_LENGTH } from "@/lib/server/global-search";

describe("normalizeSearchQuery (ADR-056)", () => {
  it("recorta y colapsa espacios", () => {
    expect(normalizeSearchQuery("  TR   0001 ")).toBe("TR 0001");
  });

  it("rechaza texto vacío, de un carácter o ausente", () => {
    expect(normalizeSearchQuery("")).toBeNull();
    expect(normalizeSearchQuery("a")).toBeNull();
    expect(normalizeSearchQuery("   ")).toBeNull();
    expect(normalizeSearchQuery(null)).toBeNull();
    expect(normalizeSearchQuery(undefined)).toBeNull();
  });

  it("acepta el mínimo y el máximo y rechaza lo que lo supera", () => {
    expect(normalizeSearchQuery("ab")).toBe("ab");
    expect(normalizeSearchQuery("x".repeat(SEARCH_MAX_LENGTH))).toHaveLength(SEARCH_MAX_LENGTH);
    expect(normalizeSearchQuery("x".repeat(SEARCH_MAX_LENGTH + 1))).toBeNull();
  });
});

describe("escapeLikePattern", () => {
  it("escapa los comodines de LIKE y la barra invertida", () => {
    expect(escapeLikePattern("50%_off")).toBe("50\\%\\_off");
    expect(escapeLikePattern("a\\b")).toBe("a\\\\b");
    expect(escapeLikePattern("TR-0001")).toBe("TR-0001");
  });
});
