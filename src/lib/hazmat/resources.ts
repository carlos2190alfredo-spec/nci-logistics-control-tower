/**
 * Conductor, cabezal y cisterna de una orden de carga peligrosa frente a los asignados al viaje (ADR-087). PURO.
 * Un código que la orden no indica no se compara.
 */
export type HazmatCrew = { driverCode?: string | null; vehicleCode?: string | null; tankCode?: string | null };

export type AssignedCrew = {
  driver: { code: string } | null;
  vehicle: { code: string; plate?: string | null } | null;
  equipment: { code: string; plate?: string | null } | null;
};

const normalize = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

export function hazmatCrewMismatches(order: HazmatCrew, assigned: AssignedCrew): string[] {
  const differences: string[] = [];
  const compare = (label: string, expected: string | null | undefined, actual: AssignedCrew["vehicle"]) => {
    const wanted = normalize(expected);
    if (!wanted || wanted === normalize(actual?.code) || wanted === normalize(actual?.plate)) return;
    differences.push(`${label} ${expected!.trim()} (asignado: ${actual?.code ?? "ninguno"})`);
  };
  compare("conductor", order.driverCode, assigned.driver);
  compare("cabezal", order.vehicleCode, assigned.vehicle);
  compare("cisterna", order.tankCode, assigned.equipment);
  return differences;
}
