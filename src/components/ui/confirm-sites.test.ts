import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * UI-08 (ADR-065): las acciones que dejan sin acceso o borran piden confirmación. Se comprueba en la fuente
 * que el formulario de cada una usa `ConfirmSubmit` y no un botón que envía al primer toque.
 */
const SITES: [name: string, file: string, marker: string][] = [
  ["suspender empresa", "src/app/platform/tenants/[tenantId]/page.tsx", 'value="suspend"'],
  ["archivar empresa", "src/app/platform/tenants/[tenantId]/page.tsx", 'value="archive"'],
  ["desactivar usuario", "src/app/t/[tenantSlug]/admin/users/page.tsx", "action={toggleMembershipAction}"],
  ["revocar excepción", "src/app/t/[tenantSlug]/compliance/page.tsx", "action={revokeComplianceExceptionAction"],
  ["revocar enlace de seguimiento", "src/components/operations/tracking-panel.tsx", "action={revoke}"],
  ["borrar excepción de agenda", "src/app/t/[tenantSlug]/admin/drivers/[driverId]/schedule/page.tsx", "action={deleteAvailabilityExceptionAction}"],
  ["cancelar solicitud (cliente)", "src/components/portal/customer-request-actions.tsx", 'value="cancel"'],
  ["descartar mensaje para el cliente", "src/components/tenant/incident-card.tsx", "action={discardCustomerMessageAction"],
  ["cerrar todas las sesiones", "src/app/account/sessions/page.tsx", "action={revokeAllSessionsAction}"],
];

describe("acciones delicadas", () => {
  it.each(SITES)("%s pide confirmación", (_name, file, marker) => {
    const source = readFileSync(path.join(process.cwd(), file), "utf8");
    const start = source.indexOf(marker);
    expect(start, `no se encontró ${marker} en ${file}`).toBeGreaterThan(-1);
    const end = source.slice(start).search(/<\/(form|ActionForm|ServerForm)>/);
    expect(source.slice(start, start + end)).toContain("<ConfirmSubmit");
  });
});
