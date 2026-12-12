/**
 * Estado que el selector del conductor debe enviar (COD-01). El estado local del selector nace de las opciones
 * del primer render y NO se actualiza cuando `router.refresh()` trae opciones nuevas: si el viaje avanzó, el valor
 * guardado ya no es una opción y habría que reenviar el estado anterior (el servidor lo cuenta como duplicado y el
 * botón diría «confirmada» sin que el viaje cambie). Se deriva siempre del conjunto vigente de opciones.
 */
export function effectiveNextStatus<T extends string>(
  selected: T | "",
  options: readonly T[],
): T | "" {
  if (selected && options.includes(selected as T)) return selected;
  return options[0] ?? "";
}
