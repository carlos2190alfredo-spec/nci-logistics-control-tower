/**
 * Capacidad y compatibilidad de la flota (ADR-086). PURA. Lo que sale de aquí AVISA al asignar; nunca bloquea.
 */
export const MAX_KG = 999_999;
export const KG_MESSAGE = "Escriba los kg como número entero de 1 a 999999, sin puntos ni comas.";

/** Devuelve los kg como número, o null si está vacío o no es válido. */
export function parseKg(value?: string | null): number | null {
  const text = value?.trim() ?? "";
  if (!/^\d{1,6}$/.test(text)) return null;
  const kg = Number(text);
  return kg > 0 ? kg : null;
}

const comparable = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/** «Cabezal, Camión rígido» → lista sin vacíos ni repetidos (sin distinguir mayúsculas ni tildes). */
export function splitVehicleTypes(value?: string | null): string[] {
  const seen = new Map<string, string>();
  for (const part of (value ?? "").split(/[,;\n]/)) {
    const type = part.replace(/\s+/g, " ").trim();
    if (type && !seen.has(comparable(type))) seen.set(comparable(type), type);
  }
  return [...seen.values()];
}

export const formatKg = (kg: number) => `${new Intl.NumberFormat("es-PA").format(kg)} kg`;

type ContainerWeights = { weightKg: number | null; tareKg: number | null; grossWeightKg: number | null; vgmKg: number | null };
type ShipmentQuantity = { quantity: unknown; unit: string | null };

function containerKg(container: ContainerWeights): number {
  return container.vgmKg ?? container.grossWeightKg ?? (container.weightKg ? container.weightKg + (container.tareKg ?? 0) : 0);
}

/** Solo las cantidades declaradas en kg o toneladas; litros, galones o sin unidad no se convierten. */
function shipmentKg({ quantity, unit }: ShipmentQuantity): number {
  const name = comparable(unit ?? "").replace(/\.$/, "");
  const factor = /^(kg|kgs|kilo|kilos|kilogramo|kilogramos)$/.test(name) ? 1 : /^(t|tm|ton|tons|tonelada|toneladas)$/.test(name) ? 1000 : 0;
  return quantity === null || quantity === undefined ? 0 : Math.round(Number(quantity) * factor) || 0;
}

/**
 * Peso conocido de la carga de un viaje, o null si no se sabe. Una orden de carga peligrosa suele describir la misma
 * carga que el contenedor: se toma la mayor de las dos sumas, no la suma de ambas.
 */
export function knownCargoKg(containers: ContainerWeights[], shipments: ShipmentQuantity[]): number | null {
  const total = <T>(rows: T[], kg: (row: T) => number) => rows.reduce((sum, row) => sum + kg(row), 0);
  return Math.max(total(containers, containerKg), total(shipments, shipmentKg)) || null;
}

/** Avisos de la combinación que se va a despachar. Sin datos (capacidad, peso o tipos) no hay aviso. */
export function fleetWarnings(input: {
  vehicle: { code: string; type: string; capacityKg?: number | null };
  equipment: { code: string; capacityKg?: number | null; compatibleVehicleTypes?: string[] } | null;
  cargoKg: number | null;
}): string[] {
  const { vehicle, equipment, cargoKg } = input;
  const warnings: string[] = [];
  const compatible = equipment?.compatibleVehicleTypes ?? [];
  if (equipment && compatible.length > 0 && !compatible.some((type) => comparable(type) === comparable(vehicle.type))) {
    warnings.push(
      `el equipo ${equipment.code} no figura como compatible con vehículos de tipo «${vehicle.type}» (admite: ${compatible.join(", ")}).`,
    );
  }
  for (const [name, unit] of [[`del equipo ${equipment?.code}`, equipment], [`del vehículo ${vehicle.code}`, vehicle]] as const) {
    if (cargoKg && unit?.capacityKg && cargoKg > unit.capacityKg) {
      warnings.push(`la carga registrada (${formatKg(cargoKg)}) supera la capacidad ${name} (${formatKg(unit.capacityKg)}).`);
    }
  }
  return warnings;
}
