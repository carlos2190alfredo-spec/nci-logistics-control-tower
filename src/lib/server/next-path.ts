/**
 * Destino al que volver después de iniciar sesión (`/login?next=...`). Archivo SIN "use server".
 *
 * Solo se acepta la ruta exacta de una invitación (`/invitacion/<token>`) o de la confirmación de un correo
 * (`/confirmar-correo/<token>`): una lista de destinos permitidos tan estrecha no deja espacio a una redirección
 * abierta (`//otro.sitio`, `https://…`, `/\otro.sitio`, rutas con `..`). Cualquier otra cosa se ignora y el inicio de
 * sesión sigue su camino normal.
 */
const ALLOWED_NEXT = /^\/(?:invitacion|confirmar-correo)\/[A-Za-z0-9_-]{20,100}$/;

export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return ALLOWED_NEXT.test(value) ? value : null;
}

/** `/login?next=/invitacion/<token>`: el enlace de "Iniciar sesión" de la página de invitación. */
export function loginPathForInvitation(token: string): string {
  const next = `/invitacion/${token}`;
  return safeNextPath(next) ? `/login?next=${encodeURIComponent(next)}` : "/login";
}

/** El enlace de «Iniciar sesión» de la página que confirma un correo nuevo. */
export function loginPathForEmailChange(token: string): string {
  const next = `/confirmar-correo/${token}`;
  return safeNextPath(next) ? `/login?next=${encodeURIComponent(next)}` : "/login";
}
