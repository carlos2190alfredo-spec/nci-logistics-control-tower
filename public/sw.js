/*
 * Service Worker de NCI Logistics Control Tower.
 * Politica: lista de permitidos. Solo se cachea lo que es publico por diseno.
 * - Shell publico exacto y sin query: /, /offline y /manifest.webmanifest. /login no: sin red el formulario
 *   no puede funcionar y se muestra /offline (ADR-066).
 * - Assets estaticos: /_next/static/*, /icons/*, /apple-touch-icon.png y /favicon.ico.
 * - Las navegaciones que fallan sin red muestran /offline, que es HTML autonomo (sin scripts ni CSS aparte).
 *   Las entradas del conductor (/inicio y /t/<empresa>/driver) muestran /offline-driver.html, que tampoco lleva
 *   datos: su script pinta la copia minima guardada en el telefono (ADR-071).
 * - Todo lo demas pasa directo a la red y nunca se guarda: /inicio, cuentas (/account), MFA,
 *   /t/*, /platform, /api/*, enlaces con token (/recuperar, /verificar-email), MinIO
 *   y cualquier otro origen. Cache Storage ignora Cache-Control: no-store, por eso la
 *   decision se toma por ruta y no por cabecera.
 * - No guarda redirecciones ni respuestas no OK (401/403/5xx); no cachea signed URLs.
 * - Elimina caches viejos al activar: subir CACHE_VERSION purga todo lo anterior.
 * - Actualizacion controlada: no ejecuta skipWaiting automaticamente.
 *   El cliente decide cuando activar la nueva version.
 */
const CACHE_VERSION = "nci-lct-v6";
const SHELL_URLS = ["/", "/offline", "/offline-driver.html", "/offline-driver.js", "/manifest.webmanifest"];
const DRIVER_ENTRY = /^\/(inicio|t\/[^/]+\/driver)\/?$/;
const STATIC_PREFIXES = ["/_next/static/", "/icons/"];
const STATIC_FILES = ["/apple-touch-icon.png", "/favicon.ico"];
// Rutas privadas: su respuesta nunca se guarda. Si una navegacion falla, se muestra /offline (que no lleva datos).
const PRIVATE_PATH_PREFIXES = [
  "/api",
  "/inicio",
  "/platform",
  "/t",
  "/account",
  "/mfa",
  "/recuperar",
  "/verificar-email",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(SHELL_URLS)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key)),
      );
      // Defensa adicional: nada fuera de la lista de permitidos sobrevive en el cache actual.
      const cache = await caches.open(CACHE_VERSION);
      const stored = await cache.keys();
      await Promise.all(
        stored
          .filter((entry) => !isCacheable(new URL(entry.url)))
          .map((entry) => cache.delete(entry)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isPrivatePath(pathname) {
  return PRIVATE_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isCacheable(url) {
  if (url.origin !== self.location.origin) return false;
  if (isPrivatePath(url.pathname)) return false;
  if (STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)))
    return true;
  if (STATIC_FILES.includes(url.pathname)) return true;
  // El shell solo se cachea sin query: /login?x=... no debe crear entradas nuevas.
  return SHELL_URLS.includes(url.pathname) && url.search === "";
}

async function networkFirstWithCache(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic" && !response.redirected) {
      cache.put(request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === "navigate") {
      const offlinePage = await cache.match("/offline");
      if (offlinePage) return offlinePage;
    }
    throw error;
  }
}

async function networkOrOfflinePage(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(CACHE_VERSION);
    const driverPage = DRIVER_ENTRY.test(new URL(request.url).pathname) ? await cache.match("/offline-driver.html") : null;
    const offlinePage = driverPage || (await cache.match("/offline"));
    if (offlinePage) return offlinePage;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Otros origenes (MinIO, signed URLs, terceros): sin intervencion y sin cache.
  if (url.origin !== self.location.origin) return;

  if (isPrivatePath(url.pathname)) {
    event.respondWith(request.mode === "navigate" ? networkOrOfflinePage(request) : fetch(request));
    return;
  }

  if (isCacheable(url)) {
    event.respondWith(networkFirstWithCache(request));
    return;
  }

  // Navegaciones a rutas que no son shell (p. ej. /login?x=1): red y, sin conexion, /offline.
  if (request.mode === "navigate") {
    event.respondWith(networkOrOfflinePage(request));
  }
});
