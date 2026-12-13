import { redirect } from "next/navigation";
import { requireAuthenticatedUser } from "@/lib/server/auth";
import { resolveHomePath } from "@/lib/server/home-path";

export const metadata = { title: "Inicio", robots: "noindex" };

/**
 * Arranque de la app instalada (ADR-066, UI-09): con sesión lleva al inicio de cada rol; sin ella, al acceso. No es
 * `/login` para no redirigir esa página, que el service worker trata como pública.
 */
export default async function StartPage() {
  const user = await requireAuthenticatedUser();
  redirect(await resolveHomePath(user.id));
}
