import { test, expect } from "@playwright/test";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";

/**
 * Causa de los «strict mode violation» intermitentes de la app del conductor: durante la revelacion del
 * streaming (loading.tsx + Suspense) el DOM contiene una segunda copia de la pagina dentro de
 * `<div hidden id="S:n">`. Estas pruebas fijan que (1) esa copia nunca es visible para el usuario y
 * (2) desaparece del todo cuando termina el streaming.
 */
test.describe("STREAM-DUP streaming no deja copias visibles", () => {
  test("STREAM-DUP-001 la copia extra de la pagina siempre esta oculta y se retira", async ({ page }) => {
    // 25 navegaciones: con la máquina cargada pasaban de los 30 s por defecto y la prueba fallaba sin defecto alguno.
    test.setTimeout(120_000);
    await login(page, "conductor1@panatruck.local", "Conductor2026!");

    // El observador corre desde el primer byte: la ventana de duplicado dura decenas de ms.
    await page.addInitScript(() => {
      const w = window as unknown as { __visibleDuplicates: number };
      w.__visibleDuplicates = 0;
      const check = () => {
        const visible = [...document.querySelectorAll("#contenido-principal")].filter((el) => !el.closest("[hidden]"));
        if (visible.length > 1) w.__visibleDuplicates += 1;
      };
      new MutationObserver(check).observe(document, { childList: true, subtree: true });
    });

    for (let i = 0; i < 25; i += 1) {
      await page.goto("/t/panatruck-demo/driver");
      await waitForStreamSettled(page);
      await expect(page.locator("#contenido-principal")).toHaveCount(1);
      await expect(page.locator('[data-testid^="driver-trip-card-"]').first()).toBeVisible();
      const cards = await page.locator('[data-testid^="driver-trip-card-"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
      expect(new Set(cards).size).toBe(cards.length);
      expect(await page.evaluate(() => (window as unknown as { __visibleDuplicates: number }).__visibleDuplicates)).toBe(0);
    }
  });
});
