/**
 * Coordenadas a partir de lo que la persona pega: «latitud, longitud» o un enlace completo de Google Maps (ADR-086).
 * PURO: solo lee el texto, sin ninguna petición de red. Por eso los enlaces cortos (maps.app.goo.gl) no se pueden leer.
 */

export type MapLocation = { ok: true; latitude: number; longitude: number } | { ok: false; message: string };

export const MAX_MAP_LOCATION_LENGTH = 2000;

const NUMBER = String.raw`[+-]?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`^\s*(?:loc:)?\s*\(?\s*(${NUMBER})\s*,\s*(${NUMBER})\s*\)?\s*$`);
/** El marcador de un lugar dentro del enlace. */
const PIN = new RegExp(String.raw`!3d(${NUMBER})!4d(${NUMBER})`, "g");
/** El centro del mapa que se estaba viendo. */
const CENTER = new RegExp(String.raw`@(${NUMBER}),(${NUMBER})`);

const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/;
const SHORT_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co", "g.page"]);

const UNKNOWN = "no se reconoce la ubicación. Pegue un enlace completo de Google Maps o «latitud, longitud», por ejemplo 8.9824, -79.5199.";
const SHORT = "los enlaces cortos (maps.app.goo.gl) no se pueden leer. Ábralo en el navegador y pegue el enlace completo o «latitud, longitud».";
const ROUTE = "ese enlace es de una ruta. Abra el lugar en Google Maps y pegue su enlace, o «latitud, longitud».";

export function formatCoordinates(latitude: number, longitude: number): string {
  return `${latitude}, ${longitude}`;
}

function point(match: RegExpMatchArray): MapLocation {
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return { ok: false, message: "coordenadas fuera de rango: la latitud va de -90 a 90 y la longitud de -180 a 180." };
  }
  return { ok: true, latitude, longitude };
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseMapLocation(input: string): MapLocation {
  const text = input.trim();
  const unknown = { ok: false as const, message: UNKNOWN };
  if (text.length > MAX_MAP_LOCATION_LENGTH) return unknown;
  const pair = PAIR.exec(text);
  if (pair) return point(pair);

  // Al compartir, el nombre del sitio suele venir pegado delante del enlace.
  const link = /(?:https?:\/\/|(?:www\.|maps\.)google\.|maps\.app\.goo\.gl\/|goo\.gl\/)\S*/i.exec(text)?.[0];
  if (!link) return unknown;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
  } catch {
    return unknown;
  }
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) return { ok: false, message: SHORT };
  if (!GOOGLE_HOST.test(host) || (!host.startsWith("maps.") && !url.pathname.startsWith("/maps"))) return unknown;

  const path = decoded(url.pathname.replaceAll("+", " "));
  const segments = path.split("/").filter((segment) => segment && !segment.startsWith("@") && !segment.startsWith("data="));
  const isRoute = segments.includes("dir");

  const pin = isRoute ? undefined : [...`${path}${decoded(url.hash)}`.matchAll(PIN)].pop();
  if (pin) return point(pin);

  for (const name of ["destination", "q", "query", "daddr", "ll"]) {
    const match = PAIR.exec(url.searchParams.get(name) ?? "");
    if (match) return point(match);
  }

  // En una ruta solo vale el último tramo (el destino); el centro del mapa sería un punto a mitad de camino.
  const inPath = (isRoute ? segments.slice(-1) : segments).map((segment) => PAIR.exec(segment)).find(Boolean);
  if (inPath) return point(inPath);
  if (isRoute) return { ok: false, message: ROUTE };

  const center = segments.length <= 1 || segments.includes("place") ? CENTER.exec(path) : null;
  return center ? point(center) : unknown;
}
