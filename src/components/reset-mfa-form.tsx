import { ActionForm, ConfirmSubmit } from "@/components/ui";
import type { ActionResult } from "@/lib/server/action-result";

/**
 * Botón «Reiniciar verificación en dos pasos» de una persona. La acción decide si quien pulsa puede hacerlo.
 * El formulario sigue montado cuando `active` pasa a falso, para que el aviso de «listo» no desaparezca.
 */
export function ResetMfaForm({
  action,
  active,
  fields,
  name,
}: {
  action: (previous: ActionResult, formData: FormData) => Promise<ActionResult>;
  /** La persona tiene la verificación activada: sin eso no hay nada que reiniciar. */
  active: boolean;
  /** Campos ocultos que identifican a la persona (membresía o correo). */
  fields: Record<string, string>;
  name: string;
}) {
  return (
    <ActionForm action={action} className="grid gap-2">
      {Object.entries(fields).map(([field, value]) => (
        <input key={field} name={field} type="hidden" value={value} />
      ))}
      {active ? (
        <ConfirmSubmit
          confirmLabel="Sí, reiniciar"
          label="Reiniciar verificación en dos pasos"
          message={`¿Reiniciar la verificación en dos pasos de ${name}? Se cerrarán sus sesiones y, al entrar con su contraseña, podrá registrar el teléfono nuevo. Compruebe antes que es esa persona quien lo pide.`}
          size="sm"
        />
      ) : null}
    </ActionForm>
  );
}
