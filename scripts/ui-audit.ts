/**
 * Auditoría de interfaz por perfil y ancho (ADR-056). Entra con las cuentas demo locales,
 * recorre las rutas principales en móvil, tableta, escritorio y ultra ancho, y por cada
 * página mide: desborde horizontal, objetivos táctiles pequeños, controles sin nombre,
 * campos sin etiqueta, h1, título, errores de consola y tiempo de carga. Guarda capturas.
 *
 * Uso: pnpm exec tsx scripts/ui-audit.ts <etiqueta> [baseURL] [perfiles,separados,por,coma] [rutas,que,terminan,en]
 * Solo contra entornos locales (las credenciales demo valen solo con APP_ENV=local).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const label = process.argv[2] ?? "audit";
const baseURL = process.argv[3] ?? "http://localhost:3100";
const onlyProfile = process.argv[4];
const onlyRoutes = process.argv[5]?.split(",");
const outDir = path.resolve("docs", "ui-audit", label);
const T = "/t/panatruck-demo";

const viewports = [
  { name: "m375", width: 375, height: 812, mobile: true },
  { name: "t768", width: 768, height: 1024, mobile: false },
  { name: "d1440", width: 1440, height: 900, mobile: false },
  { name: "w1920", width: 1920, height: 1080, mobile: false },
] as const;

type Profile = { key: string; user: string; password: string; routes: string[] };

const profiles: Profile[] = [
  {
    key: "owner",
    user: "operaciones@panatruck.local",
    password: "Operaciones2026!",
    routes: [
      T, `${T}/requests`, `${T}/incidents`, `${T}/trips`, `${T}/trips?vista=tablero`, `${T}/trips/new`,
      `${T}/history`, `${T}/customers`, `${T}/portal`, `${T}/fleet`, `${T}/admin/drivers`,
      `${T}/maintenance`, `${T}/compliance`, `${T}/containers`, `${T}/hazmat`, `${T}/finance`,
      `${T}/finance/billing`, `${T}/locations`, `${T}/services`, `${T}/activity`, `${T}/settings`,
      `${T}/admin/users`, `${T}/admin/operations-copilot`,
    ],
  },
  {
    key: "dispatcher",
    user: "despacho@panatruck.local",
    password: "Despacho2026!",
    routes: [T, `${T}/trips`, `${T}/requests`, `${T}/admin/drivers`],
  },
  {
    key: "driver",
    user: "conductor1@panatruck.local",
    password: "Conductor2026!",
    routes: [`${T}/driver`],
  },
  {
    key: "portal",
    user: "cliente@clienteportuario.local",
    password: "Cliente2026!",
    routes: [`${T}/portal`],
  },
  {
    key: "platform",
    user: "platform@nci.local",
    password: "NCIPlatform2026!",
    routes: ["/platform", "/platform/tenants", "/platform/plans", "/platform/system-status", "/platform/feedback"],
  },
];

async function login(page: Page, email: string, password: string) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto(`${baseURL}/login`, { waitUntil: "networkidle" });
    // El formulario trae credenciales demo precargadas: hay que esperar a la hidratación
    // antes de escribir o React las vuelve a poner.
    await page.waitForTimeout(600);
    await page.getByLabel("Correo").fill(email);
    await page.getByLabel("Contraseña", { exact: false }).first().fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => undefined);
    await page.waitForLoadState("networkidle");
    if (!new URL(page.url()).pathname.startsWith("/login")) return;
  }
  throw new Error(`No se pudo iniciar sesión como ${email}`);
}

const measure = () => {
  const vw = document.documentElement.clientWidth;
  const interactive = Array.from(
    document.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button]"),
  ).filter((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  });
  const small = interactive
    // El enlace "Saltar al contenido" es solo visible con foco; casillas y radios cuentan por su etiqueta.
    .filter((el) => !el.textContent?.includes("Saltar al contenido"))
    .map((el) => ({ el, r: (el.closest("label") ?? el).getBoundingClientRect() }))
    .filter(({ r }) => r.height < 39.5 || r.width < 36)
    // enlaces en línea dentro de párrafos quedan exentos (WCAG 2.5.8)
    .filter(({ el }) => !(el.tagName === "A" && el.closest("p, li, td, dd") && el.getBoundingClientRect().height >= 16))
    .slice(0, 8)
    .map(({ el, r }) => `${el.tagName.toLowerCase()}[${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 28)}] ${Math.round(r.width)}x${Math.round(r.height)}`);
  const unnamed = interactive
    .filter((el) => {
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").trim();
      const labelled = (el as HTMLInputElement).labels?.length || el.getAttribute("aria-labelledby");
      return !name && !labelled && !(el as HTMLInputElement).value;
    })
    .slice(0, 5)
    .map((el) => el.outerHTML.slice(0, 80));
  const overflow = Array.from(document.querySelectorAll<HTMLElement>("body *"))
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.right > vw + 1 && r.width > 0 && !el.closest("[class*=overflow-x], table, [data-allow-overflow]");
    })
    .slice(0, 3)
    .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)}`);
  return {
    title: document.title,
    h1: document.querySelectorAll("h1").length,
    scrollOverflow: document.documentElement.scrollWidth - vw,
    overflow,
    small,
    unnamed,
    height: document.documentElement.scrollHeight,
    mainLandmark: document.querySelectorAll("main").length,
  };
};

async function main() {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  const rows: string[] = [];
  const findings: Record<string, unknown>[] = [];

  for (const profile of profiles) {
    if (onlyProfile && !onlyProfile.split(",").includes(profile.key)) continue;
    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 120)));
      page.on("pageerror", (e) => errors.push(`pageerror ${e.message.slice(0, 120)}`));
      await login(page, profile.user, profile.password);
      for (const route of profile.routes) {
        if (onlyRoutes && !onlyRoutes.some((fragment) => route.endsWith(fragment))) continue;
        const started = Date.now();
        errors.length = 0;
        const response = await page.goto(`${baseURL}${route}`, { waitUntil: "networkidle" }).catch(() => null);
        const ms = Date.now() - started;
        const status = response?.status() ?? 0;
        await page.waitForLoadState("networkidle").catch(() => undefined);
        const m = await page.evaluate(measure).catch(() => null);
        if (!m) {
          rows.push(`${profile.key.padEnd(10)} ${vp.name.padEnd(6)} ${status} navegó durante la medición ${route}`);
          continue;
        }
        const slug = route.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "root";
        await page.screenshot({ path: path.join(outDir, `${profile.key}__${slug}__${vp.name}.png`), fullPage: false, timeout: 60000 }).catch(() => undefined);
        findings.push({ profile: profile.key, vp: vp.name, route, status, ms, errors: [...errors], ...m });
        rows.push(
          `${profile.key.padEnd(10)} ${vp.name.padEnd(6)} ${String(status).padEnd(4)} ${String(ms).padStart(5)}ms ovf=${m.scrollOverflow} h1=${m.h1} small=${m.small.length} unnamed=${m.unnamed.length} err=${errors.length} ${route}`,
        );
      }
      await context.close();
    }
  }
  await browser.close();
  await writeFile(path.join(outDir, "findings.json"), JSON.stringify(findings, null, 2));
  await writeFile(path.join(outDir, "summary.txt"), rows.join("\n") + "\n");
  console.log(rows.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
