"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Contenedor con desplazamiento horizontal: solo cuando desborda se puede alcanzar y mover con el teclado (UI-16). */
export function ScrollRegion({ children, className, label }: { children: ReactNode; className: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setScrolls(node.scrollWidth > node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div aria-label={scrolls ? label : undefined} className={className} ref={ref} role={scrolls ? "region" : undefined} tabIndex={scrolls ? 0 : undefined}>
      {children}
    </div>
  );
}
