/** ¿El enlace de un aviso es una pantalla de ESTA empresa? Cualquier otra cosa no se sigue. */
export function isTenantPath(href: string | null | undefined, tenantSlug: string): href is string {
  if (!href || href.includes("\\") || href.includes("..")) return false;
  const base = `/t/${tenantSlug}`;
  return href === base || href.startsWith(`${base}/`) || href.startsWith(`${base}?`);
}
