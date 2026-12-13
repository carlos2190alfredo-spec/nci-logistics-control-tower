"use client";

import type { ReactNode } from "react";
import type { FormAction } from "@/components/ui/form-submit";
import { ServerForm } from "@/components/ui/server-form";

/**
 * Formulario de las tarjetas de operación (viajes, solicitudes, seguimiento) para acciones que devuelven
 * `ActionResult`: muestra el mensaje de éxito o el motivo exacto del bloqueo (cumplimiento, mantenimiento,
 * conflicto de agenda, estado cambiado).
 *
 * Es un `ServerForm` (ADR-065): un rechazo no borra lo escrito y un fallo inesperado se avisa aquí mismo.
 * No resetea tras un éxito: los selectores ya muestran lo que se acaba de guardar, y un reset inmediato
 * los devolvería al valor anterior antes de que llegue la página actualizada.
 */
export function ActionForm({ action, children, className }: { action: FormAction; children: ReactNode; className?: string }) {
  return (
    <ServerForm action={action} className={className} resetOnSuccess={false}>
      {children}
    </ServerForm>
  );
}
