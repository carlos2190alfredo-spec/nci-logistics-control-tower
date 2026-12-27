/**
 * Autorizaciones de servicio del conductor: códigos de tipo de servicio guardados en `drivers.authorizations`.
 * Lista vacía = puede hacer cualquier servicio. PURO: sin base de datos.
 */
export function driverAuthorizationCodes(stored: unknown): string[] {
  return Array.isArray(stored) ? stored.map(String) : [];
}

export function isDriverAuthorized(stored: unknown, serviceTypeCode: string): boolean {
  const codes = driverAuthorizationCodes(stored);
  return codes.length === 0 || codes.includes(serviceTypeCode);
}
