/**
 * Opciones de rol para invitar o crear usuarios (Fase 2, ADR-039). Se muestran los perfiles
 * de uso diario y los roles de mando quedan en «Avanzado». Los valores y las etiquetas
 * no cambian: el servidor sigue validando el rol permitido.
 */
export function RoleOptions() {
  return (
    <>
      <option value="DISPATCHER">Despachador</option>
      <option value="DRIVER">Conductor</option>
      <option value="TENANT_ADMIN">Administrador</option>
      <optgroup label="Avanzado">
        <option value="OPERATIONS_MANAGER">Gerente de operaciones</option>
        <option value="SAFETY_MANAGER">Gerente de seguridad</option>
      </optgroup>
    </>
  );
}

/** Texto de ayuda con lo que puede hacer cada perfil de uso diario. */
export const ROLE_HELP =
  "Despachador: crea y asigna viajes. Conductor: ejecuta sus viajes desde el móvil. Administrador: gestiona personas, catálogos y configuración. Los clientes entran desde su ficha en Clientes.";
