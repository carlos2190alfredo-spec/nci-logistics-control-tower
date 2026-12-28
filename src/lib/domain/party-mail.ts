/**
 * Correos al cliente y al conductor: preferencias de la empresa y a quién avisar tras una asignación. PURO.
 */
import { toTenantLocalInput } from "@/lib/datetime";

export type EmailPrefs = { emailCustomers: boolean; emailDrivers: boolean };

/** `TenantSettings.notificationPrefs` es JSON libre: solo un `true` literal enciende un interruptor. */
export function readEmailPrefs(value: unknown): EmailPrefs {
  const prefs = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return { emailCustomers: prefs.emailCustomers === true, emailDrivers: prefs.emailDrivers === true };
}

/** La fila del viaje antes de asignar, leída con su bloqueo (nombres de columna). */
export type AssignmentBefore = {
  status: string;
  driver_id: string | null;
  vehicle_id: string | null;
  equipment_id: string | null;
  scheduled_at: Date;
};

export type AssignmentAfter = { driverId: string; vehicleId: string; equipmentId: string | null; scheduledAt: Date };

/**
 * A quién avisar tras guardar una asignación. Repetir la misma asignación no avisa a nadie; devolver a «Asignado» un
 * viaje que el conductor ya había confirmado sí, porque tiene que confirmarlo otra vez.
 */
export function assignmentMails(before: AssignmentBefore, after: AssignmentAfter) {
  const rescheduled = toTenantLocalInput(before.scheduled_at) !== toTenantLocalInput(after.scheduledAt);
  const drivers: { driverId: string; event: "assigned" | "rescheduled" | "removed" }[] = [];
  if (before.driver_id !== after.driverId) {
    if (before.driver_id) drivers.push({ driverId: before.driver_id, event: "removed" });
    drivers.push({ driverId: after.driverId, event: "assigned" });
  } else if (rescheduled) {
    drivers.push({ driverId: after.driverId, event: "rescheduled" });
  } else if (before.status !== "ASSIGNED" || before.vehicle_id !== after.vehicleId || before.equipment_id !== after.equipmentId) {
    drivers.push({ driverId: after.driverId, event: "assigned" });
  }
  return { drivers, customerRescheduled: rescheduled };
}
