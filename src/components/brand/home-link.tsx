"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Salida de las pantallas de error: a la empresa o a la plataforma donde se estaba, no a la portada (UI-14). */
export function HomeLink({ className, icon }: { className: string; icon?: ReactNode }) {
  const pathname = usePathname() ?? "";
  const tenant = /^\/t\/([a-z0-9-]+)/.exec(pathname)?.[1];
  const href = tenant ? `/t/${tenant}` : pathname.startsWith("/platform") ? "/platform" : "/";
  return (
    <Link className={className} href={href}>
      {icon}
      {href === "/" ? "Volver al inicio" : "Volver al panel"}
    </Link>
  );
}
