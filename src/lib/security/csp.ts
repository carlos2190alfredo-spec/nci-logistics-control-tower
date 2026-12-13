/**
 * Política de contenido (SEG-11). Las páginas la reciben del middleware con una clave (`nonce`) distinta en cada
 * petición, que Next pone en sus propios scripts; no hay `'unsafe-inline'` en `script-src`. Los archivos estáticos
 * (que el middleware no toca) la reciben de `next.config.ts`, sin clave.
 */
export function buildCsp({ nonce, isDev }: { nonce?: string; isDev: boolean }): string {
  const scripts = ["'self'", ...(nonce ? [`'nonce-${nonce}'`] : []), ...(isDev ? ["'unsafe-eval'"] : [])];
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `script-src ${scripts.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
  ].join("; ");
}

/** Rutas que el middleware no procesa: deben coincidir con las exclusiones de `config.matcher`. */
export const CSP_STATIC_SOURCES = ["/_next/static/:path*", "/_next/image", "/favicon.ico", "/icons/:path*", "/manifest.webmanifest", "/sw.js"];
