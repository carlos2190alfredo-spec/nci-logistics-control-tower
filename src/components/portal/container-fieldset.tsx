"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Datos del contenedor de la solicitud. Se ocultan por CSS (globals.css) si el tipo de servicio elegido no los pide y
 * además se desactivan: un campo oculto y obligatorio impediría enviar sin decir por qué. El servidor decide igual.
 */
export function ContainerFieldset({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const fieldset = ref.current;
    const form = fieldset?.closest("form");
    if (!fieldset || !form) return;
    const sync = () => {
      const option = form.querySelector<HTMLSelectElement>('select[name="serviceTypeId"]')?.selectedOptions[0];
      fieldset.disabled = Boolean(option) && !option!.hasAttribute("data-container");
    };
    // Al vaciar el formulario la selección vuelve sin evento «change»: se mira después de que se aplique.
    const afterReset = () => setTimeout(sync);
    sync();
    form.addEventListener("change", sync);
    form.addEventListener("reset", afterReset);
    return () => {
      form.removeEventListener("change", sync);
      form.removeEventListener("reset", afterReset);
    };
  }, []);
  return (
    <fieldset className={className} data-container-fields ref={ref}>
      {children}
    </fieldset>
  );
}
