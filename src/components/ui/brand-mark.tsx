"use client";

import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const TenantLogoContext = createContext<string | null>(null);

/** La monta el layout de la empresa: dentro, `BrandMark` enseña su logotipo en vez de las iniciales (ADR-086). */
export function TenantLogoProvider({ src, children }: { src: string | null; children: ReactNode }) {
  return <TenantLogoContext.Provider value={src}>{children}</TenantLogoContext.Provider>;
}

/** Sello de marca: el logotipo de la empresa o, sin él, las iniciales sobre su color primario (o el de NCI). */
export function BrandMark({ name, className, size = "md" }: { name: string; className?: string; size?: "sm" | "md" | "lg" }) {
  const logo = useContext(TenantLogoContext);
  const box = cn(
    "shrink-0 rounded-lg",
    size === "sm" && "size-7 text-[10px]",
    size === "md" && "size-9 text-xs",
    size === "lg" && "size-11 text-sm",
    className,
  );

  if (logo) {
    // `next/image` no sirve: su optimizador pediría la imagen sin la sesión de la persona.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt="" className={cn(box, "bg-white object-contain p-0.5")} data-testid="tenant-logo" src={logo} />;
  }

  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

  return (
    <span aria-hidden className={cn(box, "grid place-items-center bg-[var(--brand-primary)] font-bold text-white")}>
      {initials}
    </span>
  );
}
