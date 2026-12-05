/** A route selection is not the same thing as changing a fleet assignment. */
export type DriverVehicleLink = { id: string; vehicleId?: string | null }

/** Prefer the driver already assigned to the newly selected vehicle. If there
 * is none, keep the dispatcher's selection and warn about conflicts separately. */
export function driverForSelectedVehicle(
  vehicleId: string,
  currentDriverId: string,
  drivers: DriverVehicleLink[]
): string {
  if (!vehicleId) return currentDriverId
  return drivers.find((driver) => driver.vehicleId === vehicleId)?.id ?? currentDriverId
}

/** A driver assigned to another vehicle will be permanently reassigned by
 * route creation; this must never happen without an explicit warning. */
export function changesFleetAssignment(vehicleId: string, driverId: string, drivers: DriverVehicleLink[]): boolean {
  const driver = drivers.find((item) => item.id === driverId)
  return Boolean(vehicleId && driver?.vehicleId && driver.vehicleId !== vehicleId)
}
