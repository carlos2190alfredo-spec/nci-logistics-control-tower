-- DB-08 (resto): el estado de vehículos, equipos y conductores es texto. La aplicación solo escribe estos valores y las
-- guardas de asignación exigen `AVAILABLE`; otro valor dejaría la unidad fuera sin que ninguna pantalla lo explique.
-- CHECK y no enum para que el código desplegado funcione igual antes y después de aplicarla. No modifica filas.
-- Antes de aplicarla sobre datos reales: `pnpm db:precheck` (solo lectura).
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_status_known" CHECK ("status" IN ('AVAILABLE', 'OUT_OF_SERVICE', 'INACTIVE'));
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_status_known" CHECK ("status" IN ('AVAILABLE', 'OUT_OF_SERVICE', 'INACTIVE'));
-- El conductor además se puede editar a «En viaje» y «Fuera de servicio».
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_status_known" CHECK ("status" IN ('AVAILABLE', 'ON_TRIP', 'OFF_DUTY', 'INACTIVE'));
