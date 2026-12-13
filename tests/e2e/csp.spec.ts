import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers/auth";

/** SEG-11: ningún script en línea sin la clave de la petición, y las páginas siguen funcionando. */
const scriptSrc = (csp: string) => csp.split(";").map((part) => part.trim()).find((part) => part.startsWith("script-src ")) ?? "";

async function watchViolations(page: Page) {
  const violations: string[] = [];
  await page.exposeFunction("reportViolation", (value: string) => violations.push(value));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      // Zod prueba `new Function` y sigue sin él: ese aviso ya salía y no es un script en línea.
      if (event.blockedURI === "eval") return;
      void (window as unknown as { reportViolation: (value: string) => void }).reportViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  });
  return violations;
}

/** React hidrató: algún nodo tiene sus propiedades internas. Sin scripts, ninguno las tiene. */
const hydrated = (page: Page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll("body *")].some((node) => Object.keys(node).some((key) => key.startsWith("__reactProps$"))),
  );

test("CSP-001: cada página lleva su propia clave y no admite scripts en línea", async ({ request }) => {
  const nonces = new Set<string>();
  for (const path of ["/", "/login", "/", "/login", "/no-existe"]) {
    const response = await request.get(path);
    const directive = scriptSrc(response.headers()["content-security-policy"] ?? "");
    expect(directive, path).not.toContain("'unsafe-inline'");
    const nonce = /'nonce-([^']+)'/.exec(directive)?.[1];
    expect(nonce, path).toBeTruthy();
    nonces.add(nonce!);
    // Todo <script> ejecutable que sale en el HTML lleva esa clave.
    const scripts = (await response.text()).match(/<script\b[^>]*>/g) ?? [];
    for (const tag of scripts.filter((value) => !value.includes("application/ld+json"))) {
      expect(tag, path).toContain(`nonce="${nonce}"`);
    }
  }
  expect(nonces.size).toBe(5);
});

test("CSP-002: inicio, acceso y el centro de control hidratan sin bloqueos", async ({ page }) => {
  const violations = await watchViolations(page);
  await page.goto("/");
  await hydrated(page);
  await login(page, "owner@panatruck.local", "PanatruckOwner2026!");
  await page.goto("/t/panatruck-demo/trips");
  await hydrated(page);
  await page.goto("/offline");
  expect(violations).toEqual([]);
});
