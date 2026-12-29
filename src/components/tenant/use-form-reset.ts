"use client";

import { useEffect, useRef } from "react";

/**
 * Al limpiar un formulario los selectores vuelven a su valor inicial: el estado que dependa de ellos tiene que seguirlos.
 * Ponga la referencia en cualquier elemento dentro del formulario.
 */
export function useFormReset<T extends HTMLElement>(restore: () => void) {
  const anchor = useRef<T>(null);
  useEffect(() => {
    const form = anchor.current?.closest("form");
    form?.addEventListener("reset", restore);
    return () => form?.removeEventListener("reset", restore);
  });
  return anchor;
}
