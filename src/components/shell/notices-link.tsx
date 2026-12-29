"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Campana de avisos con los que están sin leer. La empresa sale de la ruta; el servidor vuelve a comprobar quién
 * pregunta. Fuera de una empresa (`/platform`, `/account`) no se pinta.
 */
export function NoticesLink({ className }: { className?: string }) {
  const pathname = usePathname();
  const slug = /^\/t\/([^/]+)/.exec(pathname ?? "")?.[1];
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    fetch(`/api/t/${slug}/notices/unread`, { signal: controller.signal, cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { unread?: number } | null) => {
        if (typeof data?.unread === "number") setUnread(data.unread);
      })
      // Sin señal no se sabe cuántos hay: se queda como estaba.
      .catch(() => undefined);
    return () => controller.abort();
  }, [slug, pathname]);

  if (!slug) return null;
  const label = unread ? `Avisos: ${unread} sin leer` : "Avisos";
  return (
    <Link aria-label={label} className={cn("relative", className)} data-testid="notices-link" href={`/t/${slug}/notices`} title={label}>
      <Bell aria-hidden className="size-4" />
      {unread ? (
        <span
          aria-hidden
          className="absolute -right-1.5 -top-1.5 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold leading-5 text-primary-foreground"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
