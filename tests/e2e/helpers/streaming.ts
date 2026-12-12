import type { Page } from "@playwright/test";

/**
 * Espera a que termine el streaming de React (Suspense) de la pagina actual.
 *
 * Las rutas bajo `/t/[tenantSlug]` tienen `loading.tsx`, asi que Next envia primero el esqueleto y
 * despues el contenido real dentro de `<div hidden id="S:n">`, que un script en linea mueve a su
 * lugar y retira. Mientras React 19.2 revela la frontera, durante unas decenas de milisegundos y a veces
 * pasado el evento `load`, el DOM contiene DOS copias de la pagina: la que ya se mostro y la del
 * buffer `hidden`. El usuario nunca ve la segunda (esta oculta; lo comprueba `streaming-duplicates.spec.ts`),
 * pero un locator de Playwright si la cuenta y `strict mode` falla de inmediato, sin reintentar.
 *
 * Llamar despues de `page.goto`/`reload` y antes de usar locators que deben resolver a un solo elemento.
 */
export async function waitForStreamSettled(page: Page) {
  await page.waitForFunction(
    () => !document.querySelector('div[hidden][id^="S:"], template[id^="B:"]'),
    undefined,
    { timeout: 15_000 },
  );
}

/** `page.goto` seguido de `waitForStreamSettled`. */
export async function gotoSettled(page: Page, url: string) {
  await page.goto(url);
  await waitForStreamSettled(page);
}
