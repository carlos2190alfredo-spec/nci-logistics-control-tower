import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantRole } from "@/generated/prisma";

/**
 * AUTZ-07: quién puede entrar en cada página, acción y API del equipo de la empresa, comprobado llamando a cada una.
 *
 * Se sustituye la guardia (`auth` / `api-tenant`) por un doble que anota los roles admitidos y corta. Así la prueba
 * no depende de cómo se escriba la comprobación (lista de roles o permiso de la matriz): solo de su resultado.
 * Si un cambio altera una fila de esta tabla, cambia quién puede hacer algo: se decide, no se ajusta sin más.
 */
const state = vi.hoisted(() => ({
  seen: [] as string[][],
  /** Rol con el que la guardia deja pasar; `null`: corta siempre (solo se anota quién podía). */
  passAs: null as null | string,
}));

vi.mock("@/lib/server/auth", async () => {
  const { getRolesForPermission } = await vi.importActual<typeof import("@/lib/domain/tenant-permissions")>(
    "@/lib/domain/tenant-permissions",
  );
  const guard = (roles: readonly string[]) => {
    state.seen.push([...roles]);
    if (state.passAs && roles.includes(state.passAs)) {
      return Promise.resolve({
        user: { id: "user-1", name: "Persona" },
        tenant: { id: "tenant-1", slug: "acme", name: "Acme", status: "ACTIVE" },
        membership: { id: "m-1", role: state.passAs },
      });
    }
    return Promise.reject(new Error("GUARD"));
  };
  return {
    // Cualquier miembro de la empresa (o usuario de su portal, que no tiene rol del equipo).
    requireTenantAccess: () => guard(["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER"]),
    requireTenantPerson: () => guard(["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER"]),
    requirePlatformRole: (roles: string[]) => guard(roles),
    requireTenantRole: (_slug: string, roles: string[]) => guard(roles),
    requireTenantPermission: (_slug: string, permission: Parameters<typeof getRolesForPermission>[0]) =>
      guard(getRolesForPermission(permission)),
    // Portal del cliente: ningún rol del equipo; solo la membresía de una cuenta de cliente.
    requireCustomerMembership: () => guard([]),
  };
});

vi.mock("@/lib/server/api-tenant", async () => {
  const { getRolesForPermission } = await vi.importActual<typeof import("@/lib/domain/tenant-permissions")>(
    "@/lib/domain/tenant-permissions",
  );
  const guard = (roles: readonly string[]) => {
    state.seen.push([...roles]);
    return Promise.reject(new Error("GUARD"));
  };
  return {
    // Cualquier persona vinculada a la empresa, como `requireTenantAccess`.
    getApiTenantUser: () => guard(["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER"]),
    getApiTenantAccess: (_slug: string, roles: string[]) => guard(roles),
    getApiTenantPermission: (_slug: string, permission: Parameters<typeof getRolesForPermission>[0]) =>
      guard(getRolesForPermission(permission)),
  };
});

vi.mock("@/lib/server/modules", () => ({
  isModuleEnabled: async () => false,
  requireModuleEnabled: async () => undefined,
  getEnabledModules: async () => [],
  getModuleAccess: async () => ({ enabled: [], notInPlan: [] }),
  isModuleNotInPlan: async () => false,
}));

const CODES: Record<string, TenantRole> = {
  O: "TENANT_OWNER",
  A: "TENANT_ADMIN",
  M: "OPERATIONS_MANAGER",
  D: "DISPATCHER",
  S: "SAFETY_MANAGER",
  R: "DRIVER",
};
const ORDER = Object.keys(CODES);
const encode = (roles: readonly string[]) => ORDER.filter((code) => roles.includes(CODES[code]!)).join("");

const params = (extra: Record<string, string> = {}) => ({
  params: Promise.resolve({ tenantSlug: "acme", ...extra }),
  searchParams: Promise.resolve({}),
});
const ID = "7a000000-0000-4000-8000-000000000001";
const IDLE = { status: "idle" } as const;
const form = (values: Record<string, string> = {}) => {
  const data = new FormData();
  data.set("tenantSlug", "acme");
  data.set("context", "tenant");
  data.set("status", "RESOLVED");
  data.set("body", "texto");
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

type Entry = [name: string, roles: string, run: () => Promise<unknown>];
type AnyFn = (...args: unknown[]) => Promise<unknown>;
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = (loader: () => Promise<any>, name: string, ...args: unknown[]) => async () =>
  ((await loader())[name] as AnyFn)(...args);
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Acción ligada a la empresa: `(slug, previous, formData)`. */
const bound = (loader: () => Promise<object>, name: string) => load(loader, name, "acme", IDLE, form());
/** Acción que recibe la empresa en el formulario: `(previous, formData)`. */
const formed = (loader: () => Promise<object>, name: string) => load(loader, name, IDLE, form());
/** Con origen y tipo válidos: las comprobaciones anteriores a la guardia no deben cortar la llamada. */
const apiRequest = (method: string) =>
  new Request("http://localhost:3000/api", {
    method,
    headers: { origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json" },
  });
const page = (loader: () => Promise<object>, extra?: Record<string, string>) => load(loader, "default", params(extra));
const request = (loader: () => Promise<object>, method: "GET" | "POST", extra?: Record<string, string>) =>
  load(loader, method, apiRequest(method), { params: Promise.resolve({ tenantSlug: "acme", ...extra }) });

const PAGES: Entry[] = [
  ["/", "OAMDS", page(() => import("@/app/t/[tenantSlug]/page"))],
  ["/activity", "OAMDS", page(() => import("@/app/t/[tenantSlug]/activity/page"))],
  ["/compliance", "OAMS", page(() => import("@/app/t/[tenantSlug]/compliance/page"))],
  ["/compliance/rules", "OAMS", page(() => import("@/app/t/[tenantSlug]/compliance/rules/page"))],
  ["/containers", "OAMDS", page(() => import("@/app/t/[tenantSlug]/containers/page"))],
  ["/containers/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/containers/[containerId]/page"), { containerId: ID })],
  ["/customers", "OAMDS", page(() => import("@/app/t/[tenantSlug]/customers/page"))],
  ["/customers/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/customers/[customerId]/page"), { customerId: ID })],
  ["/driver", "ODR", page(() => import("@/app/t/[tenantSlug]/driver/page"))],
  ["/finance", "OA", page(() => import("@/app/t/[tenantSlug]/finance/page"))],
  ["/finance/billing", "OA", page(() => import("@/app/t/[tenantSlug]/finance/billing/page"))],
  ["/finance/lines", "OA", page(() => import("@/app/t/[tenantSlug]/finance/lines/page"))],
  ["/fleet", "OAMDS", page(() => import("@/app/t/[tenantSlug]/fleet/page"))],
  ["/fleet/equipment/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/fleet/equipment/[equipmentId]/page"), { equipmentId: ID })],
  ["/fleet/vehicles/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/fleet/vehicles/[vehicleId]/page"), { vehicleId: ID })],
  ["/hazmat", "OAMDS", page(() => import("@/app/t/[tenantSlug]/hazmat/page"))],
  ["/hazmat/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/hazmat/[shipmentId]/page"), { shipmentId: ID })],
  ["/history", "OAMDS", page(() => import("@/app/t/[tenantSlug]/history/page"))],
  ["/incidents", "OAMDS", page(() => import("@/app/t/[tenantSlug]/incidents/page"))],
  ["/live", "OAM", page(() => import("@/app/t/[tenantSlug]/live/page"))],
  ["/locations", "OAMDS", page(() => import("@/app/t/[tenantSlug]/locations/page"))],
  ["/locations/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/locations/[locationId]/page"), { locationId: ID })],
  ["/maintenance", "OAMS", page(() => import("@/app/t/[tenantSlug]/maintenance/page"))],
  ["/requests", "OAMDS", page(() => import("@/app/t/[tenantSlug]/requests/page"))],
  ["/services", "OAMDS", page(() => import("@/app/t/[tenantSlug]/services/page"))],
  ["/services/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/services/[serviceTypeId]/page"), { serviceTypeId: ID })],
  ["/settings", "OA", page(() => import("@/app/t/[tenantSlug]/settings/page"))],
  ["/trips", "OAMDS", page(() => import("@/app/t/[tenantSlug]/trips/page"))],
  ["/trips/new", "OMD", page(() => import("@/app/t/[tenantSlug]/trips/new/page"))],
  ["/trips/[id]", "OAMDS", page(() => import("@/app/t/[tenantSlug]/trips/[tripId]/page"), { tripId: ID })],
  ["/admin", "OA", page(() => import("@/app/t/[tenantSlug]/admin/page"))],
  ["/admin/activity", "OA", page(() => import("@/app/t/[tenantSlug]/admin/activity/page"))],
  ["/admin/drivers", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/drivers/page"))],
  ["/admin/drivers/new", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/drivers/new/page"))],
  ["/admin/drivers/[id]/edit", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/drivers/[driverId]/edit/page"), { driverId: ID })],
  ["/admin/drivers/[id]/schedule", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/drivers/[driverId]/schedule/page"), { driverId: ID })],
  ["/admin/feedback", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/feedback/page"))],
  ["/admin/feedback/[id]", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/feedback/[feedbackId]/page"), { feedbackId: ID })],
  ["/admin/integrations", "OA", page(() => import("@/app/t/[tenantSlug]/admin/integrations/page"))],
  ["/admin/integrations/[type]", "O", page(() => import("@/app/t/[tenantSlug]/admin/integrations/[connectorType]/page"), { connectorType: "email" })],
  ["/admin/invitations", "OA", page(() => import("@/app/t/[tenantSlug]/admin/invitations/page"))],
  ["/admin/operations-copilot", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/operations-copilot/page"))],
  ["/admin/operations-insights", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/operations-insights/page"))],
  ["/admin/recommendations", "OAM", page(() => import("@/app/t/[tenantSlug]/admin/recommendations/page"))],
  ["/admin/security", "OA", page(() => import("@/app/t/[tenantSlug]/admin/security/page"))],
  ["/admin/users", "OA", page(() => import("@/app/t/[tenantSlug]/admin/users/page"))],
  ["/admin/users/new", "OA", page(() => import("@/app/t/[tenantSlug]/admin/users/new/page"))],
  ["/admin/users/[id]/edit", "OA", page(() => import("@/app/t/[tenantSlug]/admin/users/[membershipId]/edit/page"), { membershipId: ID })],
  ["/notices", "OAMDSR", page(() => import("@/app/t/[tenantSlug]/notices/page"))],
];

const APIS: Entry[] = [
  ["notices/unread", "OAMDSR", request(() => import("@/app/api/t/[tenantSlug]/notices/unread/route"), "GET")],
  ["search", "OAMDS", request(() => import("@/app/api/t/[tenantSlug]/search/route"), "GET")],
  ["export/trips", "OAMDS", request(() => import("@/app/api/t/[tenantSlug]/export/[kind]/route"), "GET", { kind: "trips" })],
  ["compliance/report.pdf", "OAMS", request(() => import("@/app/api/t/[tenantSlug]/compliance/report.pdf/route"), "GET")],
  ["compliance/[id]/photo", "OAMS", request(() => import("@/app/api/t/[tenantSlug]/compliance/[documentId]/photo/route"), "GET", { documentId: ID })],
  ["containers/[id]/photos/[fileId]", "OAMDS", request(() => import("@/app/api/t/[tenantSlug]/containers/[containerId]/photos/[fileId]/route"), "GET", { containerId: ID, fileId: ID })],
  ["hazmat/[id]/photos/[fileId]", "OAMDS", request(() => import("@/app/api/t/[tenantSlug]/hazmat/[shipmentId]/photos/[fileId]/route"), "GET", { shipmentId: ID, fileId: ID })],
  ["finance/report.pdf", "OA", request(() => import("@/app/api/t/[tenantSlug]/finance/report.pdf/route"), "GET")],
  ["evidence/[id]", "OAM", request(() => import("@/app/api/t/[tenantSlug]/evidence/[documentId]/route"), "GET", { documentId: ID })],
  ["driver/attachment POST", "ODR", request(() => import("@/app/api/t/[tenantSlug]/driver/attachment/route"), "POST")],
  ["driver/attachment GET", "ODR", request(() => import("@/app/api/t/[tenantSlug]/driver/attachment/route"), "GET")],
  ["driver/sync", "ODR", request(() => import("@/app/api/t/[tenantSlug]/driver/sync/route"), "POST")],
  ["driver/delivery", "ODR", request(() => import("@/app/api/t/[tenantSlug]/driver/delivery/route"), "POST")],
  ["driver/live-location", "R", request(() => import("@/app/api/t/[tenantSlug]/driver/live-location/route"), "POST")],
  ["driver/pwa-telemetry", "R", request(() => import("@/app/api/t/[tenantSlug]/driver/pwa-telemetry/route"), "POST")],
  ["branding/logo", "OAMDSR", request(() => import("@/app/api/t/[tenantSlug]/branding/logo/route"), "GET")],
];

const trips = () => import("@/lib/server/actions");
const ai = () => import("@/lib/server/ai-actions");
const billing = () => import("@/lib/server/billing-actions");
const catalog = () => import("@/lib/server/catalog-actions");
const compliance = () => import("@/lib/server/compliance-actions");
const rules = () => import("@/lib/server/compliance-rule-actions");
const containers = () => import("@/lib/server/container-actions");
const copilot = () => import("@/lib/server/copilot-actions");
const customers = () => import("@/lib/server/customer-actions");
const contacts = () => import("@/lib/server/customer-contact-actions");
const customerUsers = () => import("@/lib/server/customer-user-actions");
const exceptions = () => import("@/lib/server/exception-actions");
const feedback = () => import("@/lib/server/feedback-actions");
const finance = () => import("@/lib/server/finance-actions");
const fleet = () => import("@/lib/server/fleet-actions");
const hazmat = () => import("@/lib/server/hazmat-actions");
const incidents = () => import("@/lib/server/incident-actions");
const integrations = () => import("@/lib/server/integration-actions");
const invitations = () => import("@/lib/server/invitation-actions");
const live = () => import("@/lib/server/live-location-actions");
const maintenance = () => import("@/lib/server/maintenance-actions");
const schedule = () => import("@/lib/server/driver-schedule-actions");
const users = () => import("@/lib/server/tenant-user-actions");

const ACTIONS: Entry[] = [
  ["assignTripAction", "OAMD", bound(trips, "assignTripAction")],
  ["transitionTripAction", "OAMDSR", bound(trips, "transitionTripAction")],
  ["reportIncidentAction", "OAMDSR", bound(trips, "reportIncidentAction")],
  ["submitProofAction", "ODR", bound(trips, "submitProofAction")],
  ["approveProofAction", "OAM", bound(trips, "approveProofAction")],
  ["rejectProofAction", "OAM", bound(trips, "rejectProofAction")],
  ["setTripEtaAction", "OMD", bound(() => import("@/lib/server/trip-eta-actions"), "setTripEtaAction")],
  ["rescheduleTripAction", "OAMD", bound(() => import("@/lib/server/reschedule-actions"), "rescheduleTripAction")],
  ["reassignInRouteAction", "OAMD", bound(() => import("@/lib/server/reassign-actions"), "reassignInRouteAction")],
  ["correctTripAction", "OMD", bound(() => import("@/lib/server/trip-correction-actions"), "correctTripAction")],
  ["updateDriverAuthorizationsAction", "OAM", load(() => import("@/lib/server/driver-authorization-actions"), "updateDriverAuthorizationsAction", "acme", ID, IDLE, form())],
  ["uploadTripPhotoAction", "OAM", bound(() => import("@/lib/server/trip-photo-actions"), "uploadTripPhotoAction")],
  ["createTripByOperationsAction", "OMD", bound(() => import("@/lib/server/trip-create-actions"), "createTripByOperationsAction")],
  ["confirmRequestAsTripAction", "OMD", bound(() => import("@/lib/server/request-actions"), "confirmRequestAsTripAction")],
  ["reviewRequestAction", "OMD", bound(() => import("@/lib/server/request-actions"), "reviewRequestAction")],
  ["createTrackingLinkAction", "OAMD", bound(() => import("@/lib/server/tracking-actions"), "createTrackingLinkAction")],
  ["revokeTrackingLinkAction", "OAMD", bound(() => import("@/lib/server/tracking-actions"), "revokeTrackingLinkAction")],
  ["calculateRouteEstimateAction", "OAMD", formed(() => import("@/lib/server/route-actions"), "calculateRouteEstimateAction")],
  ["saveTripStopsAction", "OAMD", formed(() => import("@/lib/server/route-actions"), "saveTripStopsAction")],
  ["generateDriverRecommendationAction", "OAMD", formed(() => import("@/lib/server/driver-recommendation-actions"), "generateDriverRecommendationAction")],
  ["dismissDriverRecommendationAction", "OAMD", bound(() => import("@/lib/server/driver-recommendation-actions"), "dismissDriverRecommendationAction")],
  ["followUpIncidentAction", "OAMD", bound(incidents, "followUpIncidentAction")],
  ["approveCustomerMessageAction", "OAMD", bound(incidents, "approveCustomerMessageAction")],
  ["discardCustomerMessageAction", "OAMD", bound(incidents, "discardCustomerMessageAction")],
  ["updateIncidentDetailsAction", "OAMD", bound(incidents, "updateIncidentDetailsAction")],
  ["changeRecommendationStatusAction", "OAM", formed(ai, "changeRecommendationStatusAction")],
  ["generateRecommendationsAction", "OA", load(ai, "generateRecommendationsAction", form())],
  ["setExternalAiConsentAction", "O", formed(ai, "setExternalAiConsentAction")],
  ["toggleAiSettingAction", "OA", formed(ai, "toggleAiSettingAction")],
  ["generateOperationsSummaryAction", "OAM", load(copilot, "generateOperationsSummaryAction", form())],
  ["summarizeFeedbackAction", "OA", load(copilot, "summarizeFeedbackAction", form())],
  ["summarizeIncidentsAction", "OAM", load(copilot, "summarizeIncidentsAction", form())],
  ["getCopilotStatusAction", "OAM", load(copilot, "getCopilotStatusAction", "acme")],
  ["changeFeedbackStatusAction", "OAM", formed(feedback, "changeFeedbackStatusAction")],
  ["addFeedbackCommentAction", "OAM", formed(feedback, "addFeedbackCommentAction")],
  ["submitFeedbackAction", "OAM", bound(feedback, "submitFeedbackAction")],
  ["saveRateCardAction", "OA", bound(billing, "saveRateCardAction")],
  ["setRateCardActiveAction", "OA", load(billing, "setRateCardActiveAction", "acme", ID, false)],
  ["markTripBilledAction", "OA", load(billing, "markTripBilledAction", "acme", ID, IDLE, form())],
  ["annulBillingMarkAction", "OA", load(billing, "annulBillingMarkAction", "acme", ID, IDLE, form())],
  ["addFinancialEntryAction", "OA", bound(finance, "addFinancialEntryAction")],
  ["voidFinancialEntryAction", "OA", bound(finance, "voidFinancialEntryAction")],
  ["createLocationAction", "OAM", bound(catalog, "createLocationAction")],
  ["updateLocationAction", "OAM", bound(catalog, "updateLocationAction")],
  ["setLocationActiveAction", "OAM", load(catalog, "setLocationActiveAction", "acme", ID, false)],
  ["createServiceTypeAction", "OAM", bound(catalog, "createServiceTypeAction")],
  ["updateServiceTypeAction", "OAM", bound(catalog, "updateServiceTypeAction")],
  ["setServiceTypeActiveAction", "OAM", load(catalog, "setServiceTypeActiveAction", "acme", ID, false)],
  ["loadServiceTypeTemplatesAction", "OAM", load(catalog, "loadServiceTypeTemplatesAction", "acme")],
  ["importCatalogCsvAction", "OAM", bound(() => import("@/lib/server/import-actions"), "importCatalogCsvAction")],
  ["createCustomerAction", "OAM", bound(customers, "createCustomerAction")],
  ["updateCustomerAction", "OAM", bound(customers, "updateCustomerAction")],
  ["setCustomerActiveAction", "OAM", load(customers, "setCustomerActiveAction", "acme", ID, false)],
  ["createCustomerContactAction", "OAM", load(contacts, "createCustomerContactAction", "acme", ID, IDLE, form())],
  ["updateCustomerContactAction", "OAM", load(contacts, "updateCustomerContactAction", "acme", ID, IDLE, form())],
  ["deleteCustomerContactAction", "OAM", load(contacts, "deleteCustomerContactAction", "acme", ID, IDLE, form())],
  ["createVehicleAction", "OAM", bound(fleet, "createVehicleAction")],
  ["updateVehicleAction", "OAM", bound(fleet, "updateVehicleAction")],
  ["createEquipmentAction", "OAM", bound(fleet, "createEquipmentAction")],
  ["updateEquipmentAction", "OAM", bound(fleet, "updateEquipmentAction")],
  ["setAssetActiveAction", "OAM", load(fleet, "setAssetActiveAction", "acme", "vehicle", ID, false)],
  ["createCustomerUserAction", "OA", bound(customerUsers, "createCustomerUserAction")],
  ["setCustomerAccessActiveAction", "OA", load(customerUsers, "setCustomerAccessActiveAction", "acme", ID, false)],
  ["resendCustomerAccessAction", "OA", load(customerUsers, "resendCustomerAccessAction", "acme", ID)],
  ["createComplianceDocumentAction", "OAS", bound(compliance, "createComplianceDocumentAction")],
  ["verifyComplianceDocumentAction", "OAS", bound(compliance, "verifyComplianceDocumentAction")],
  ["createComplianceRuleAction", "OAS", bound(rules, "createComplianceRuleAction")],
  ["updateComplianceRuleAction", "OAS", bound(rules, "updateComplianceRuleAction")],
  ["setComplianceRuleActiveAction", "OAS", bound(rules, "setComplianceRuleActiveAction")],
  ["approveComplianceExceptionAction", "OAS", bound(exceptions, "approveComplianceExceptionAction")],
  ["revokeComplianceExceptionAction", "OAS", bound(exceptions, "revokeComplianceExceptionAction")],
  ["createContainerAction", "OAMD", bound(containers, "createContainerAction")],
  ["transitionContainerAction", "OAMD", bound(containers, "transitionContainerAction")],
  ["setContainerReleaseAction", "OAMD", bound(containers, "setContainerReleaseAction")],
  ["addContainerChargeAction", "OAMD", bound(containers, "addContainerChargeAction")],
  ["saveContainerDatesAction", "OAMD", bound(containers, "saveContainerDatesAction")],
  ["closeContainerChargeAction", "OAMD", bound(containers, "closeContainerChargeAction")],
  ["transferContainerChargeAction", "OA", bound(containers, "transferContainerChargeAction")],
  ["createHazmatShipmentAction", "OAMS", bound(hazmat, "createHazmatShipmentAction")],
  ["refreshHazmatComplianceAction", "OAMS", bound(hazmat, "refreshHazmatComplianceAction")],
  ["approveHazmatDispatchAction", "OAS", bound(hazmat, "approveHazmatDispatchAction")],
  ["transitionHazmatAction", "OAMS", bound(hazmat, "transitionHazmatAction")],
  ["updateHazmatShipmentAction", "OAMS", bound(hazmat, "updateHazmatShipmentAction")],
  ["recordHazmatQuantitiesAction", "OAMS", bound(hazmat, "recordHazmatQuantitiesAction")],
  ["createMaintenanceOrderAction", "OAM", bound(maintenance, "createMaintenanceOrderAction")],
  ["transitionMaintenanceOrderAction", "OAM", bound(maintenance, "transitionMaintenanceOrderAction")],
  ["recordOdometerAction", "OAM", bound(maintenance, "recordOdometerAction")],
  ["fixMaintenanceOrderCodeAction", "OAM", bound(maintenance, "fixMaintenanceOrderCodeAction")],
  ["correctMaintenanceCostAction", "OAM", bound(maintenance, "correctMaintenanceCostAction")],
  ["openNoticeAction", "OAMDSR", bound(() => import("@/lib/server/notice-actions"), "openNoticeAction")],
  ["markAllNoticesReadAction", "OAMDSR", bound(() => import("@/lib/server/notice-actions"), "markAllNoticesReadAction")],
  ["uploadContainerPhotoAction", "OAMD", bound(() => import("@/lib/server/record-photo-actions"), "uploadContainerPhotoAction")],
  ["uploadHazmatPhotoAction", "OAMS", bound(() => import("@/lib/server/record-photo-actions"), "uploadHazmatPhotoAction")],
  ["saveIntegrationConfigAction", "O", formed(integrations, "saveIntegrationConfigAction")],
  ["toggleIntegrationAction", "O", formed(integrations, "toggleIntegrationAction")],
  ["testIntegrationAction", "O", load(integrations, "testIntegrationAction", form())],
  ["createInvitation", "OA", load(invitations, "createInvitation", "acme", "a@b.test", "DISPATCHER")],
  ["listPendingInvitations", "OA", load(invitations, "listPendingInvitations", "acme")],
  ["revokeInvitation", "OA", load(invitations, "revokeInvitation", "acme", ID)],
  ["createTenantUserAction", "OA", bound(users, "createTenantUserAction")],
  ["updateTenantUserAction", "OA", bound(users, "updateTenantUserAction")],
  ["toggleMembershipAction", "OA", formed(users, "toggleMembershipAction")],
  ["resetTeamMemberMfaAction", "OA", bound(() => import("@/lib/server/mfa-reset-actions"), "resetTeamMemberMfaAction")],
  ["resetPortalUserMfaAction", "OA", bound(() => import("@/lib/server/mfa-reset-actions"), "resetPortalUserMfaAction")],
  ["createDriverAction", "OAM", load(users, "createDriverAction", "acme", form())],
  ["updateDriverAction", "OAM", load(users, "updateDriverAction", "acme", ID, form())],
  ["linkDriverUserAction", "OAM", load(() => import("@/lib/server/driver-link-actions"), "linkDriverUserAction", "acme", ID, form())],
  ["saveDriverScheduleAction", "OAM", bound(schedule, "saveDriverScheduleAction")],
  ["addAvailabilityExceptionAction", "OAM", bound(schedule, "addAvailabilityExceptionAction")],
  ["deleteAvailabilityExceptionAction", "OAM", formed(schedule, "deleteAvailabilityExceptionAction")],
  ["setTenantModuleAction", "OA", load(() => import("@/lib/server/module-actions"), "setTenantModuleAction", "acme", "finance", true)],
  ["updateSupportMailAction", "OA", bound(() => import("@/lib/server/settings-actions"), "updateSupportMailAction")],
  ["updateEmailPrefsAction", "OA", bound(() => import("@/lib/server/settings-actions"), "updateEmailPrefsAction")],
  ["updateExpiryRemindersAction", "OA", bound(() => import("@/lib/server/settings-actions"), "updateExpiryRemindersAction")],
  // Administración y módulos.
  ["resendInvitation", "OA", load(invitations, "resendInvitation", "acme", ID)],
  ["updateBrandingAction", "OA", bound(() => import("@/lib/server/settings-actions"), "updateBrandingAction")],
  ["updateCompanyDataAction", "OA", bound(() => import("@/lib/server/settings-actions"), "updateCompanyDataAction")],
  ["disputeContainerChargeAction", "OAMD", bound(containers, "disputeContainerChargeAction")],
  ["resolveContainerChargeDisputeAction", "OAMD", bound(containers, "resolveContainerChargeDisputeAction")],
  ["uploadTenantLogoAction", "OA", bound(() => import("@/lib/server/settings-actions"), "uploadTenantLogoAction")],
  ["removeTenantLogoAction", "OA", bound(() => import("@/lib/server/settings-actions"), "removeTenantLogoAction")],
  ["updateContainerAction", "OAMD", bound(containers, "updateContainerAction")],
  ["voidContainerChargeAction", "OAMD", bound(containers, "voidContainerChargeAction")],
  ["updateComplianceDocumentAction", "OAS", bound(() => import("@/lib/server/compliance-actions"), "updateComplianceDocumentAction")],
  ["uploadCompliancePhotoAction", "OAS", bound(compliance, "uploadCompliancePhotoAction")],
  ["updateMaintenanceOrderAction", "OAM", bound(() => import("@/lib/server/maintenance-actions"), "updateMaintenanceOrderAction")],
  ["acceptLocationConsentAction", "R", bound(() => import("@/lib/server/driver-position-actions"), "acceptLocationConsentAction")],
  ["revokeLocationConsentAction", "R", bound(() => import("@/lib/server/driver-position-actions"), "revokeLocationConsentAction")],
  ["acceptLiveConsentAction", "R", bound(live, "acceptLiveConsentAction")],
  ["revokeLiveConsentAction", "R", bound(live, "revokeLiveConsentAction")],
  ["pauseLiveSharingAction", "R", bound(live, "pauseLiveSharingAction")],
  ["resumeLiveSharingAction", "R", bound(live, "resumeLiveSharingAction")],
  ["createDeviceCodeAction", "R", bound(live, "createDeviceCodeAction")],
  ["removeDeviceCodeAction", "R", bound(live, "removeDeviceCodeAction")],
  // Portal del cliente: nadie del equipo de la empresa.
  ["updateDraftRequestAction", "", load(trips, "updateDraftRequestAction", "acme", ID, IDLE, form())],
  ["createPortalContactAction", "", bound(() => import("@/lib/server/portal-contact-actions"), "createPortalContactAction")],
  ["updatePortalContactAction", "", load(() => import("@/lib/server/portal-contact-actions"), "updatePortalContactAction", "acme", ID, IDLE, form())],
  ["deletePortalContactAction", "", load(() => import("@/lib/server/portal-contact-actions"), "deletePortalContactAction", "acme", ID, IDLE, form())],
];

beforeEach(() => {
  state.seen = [];
  state.passAs = null;
});

async function rolesOf(run: () => Promise<unknown>) {
  await expect(run()).rejects.toThrow("GUARD");
  expect(state.seen).toHaveLength(1);
  return encode(state.seen[0]!);
}

describe.each([
  ["páginas", PAGES],
  ["APIs", APIS],
  ["acciones", ACTIONS],
])("quién entra: %s (O propietario, A administrador, M operaciones, D despacho, S seguridad, R conductor)", (_kind, entries) => {
  it.each(entries)("%s → %s", async (_name, expected, run) => {
    expect(await rolesOf(run)).toBe(expected);
  }, 30_000);
});

describe("roles por área: qué acciones aceptan", () => {
  const accepted = async (role: TenantRole) => {
    const names: string[] = [];
    for (const [name, , run] of ACTIONS) {
      state.seen = [];
      await expect(run()).rejects.toThrow("GUARD");
      if (state.seen[0]!.includes(role)) names.push(name);
    }
    return names.sort();
  };

  it.each<[TenantRole, string[]]>([
    ["AUDITOR", []],
    ["FINANCE", [
      "addContainerChargeAction", "addFinancialEntryAction", "annulBillingMarkAction", "closeContainerChargeAction",
      "disputeContainerChargeAction", "markTripBilledAction", "resolveContainerChargeDisputeAction", "saveRateCardAction",
      "setRateCardActiveAction", "transferContainerChargeAction", "voidContainerChargeAction", "voidFinancialEntryAction",
    ]],
    ["COMPLIANCE", [
      "createComplianceDocumentAction",
      "createComplianceRuleAction",
      "createHazmatShipmentAction",
      "recordHazmatQuantitiesAction",
      "refreshHazmatComplianceAction",
      "reportIncidentAction",
      "setComplianceRuleActiveAction",
      "transitionHazmatAction",
      "updateComplianceDocumentAction",
      "updateComplianceRuleAction",
      "updateHazmatShipmentAction",
      "uploadCompliancePhotoAction",
      "uploadHazmatPhotoAction",
      "verifyComplianceDocumentAction",
    ]],
    ["MAINTENANCE", [
      "correctMaintenanceCostAction", "createEquipmentAction", "createMaintenanceOrderAction", "createVehicleAction", "fixMaintenanceOrderCodeAction",
      "recordOdometerAction", "setAssetActiveAction", "transitionMaintenanceOrderAction", "updateEquipmentAction",
      "updateMaintenanceOrderAction", "updateVehicleAction",
    ]],
    ["CUSTOMER_SERVICE", [
      "approveCustomerMessageAction", "confirmRequestAsTripAction", "createCustomerAction", "createTrackingLinkAction",
      "discardCustomerMessageAction", "reviewRequestAction", "revokeTrackingLinkAction", "setCustomerActiveAction",
      "updateCustomerAction",
    ]],
  ])("%s", async (role, expected) => {
    expect(await accepted(role)).toEqual(expected);
  }, 60_000);
});

describe("plataforma", () => {
  it("cambiar el estado de la suscripción: solo el super administrador", async () => {
    const run = formed(() => import("@/lib/server/tenant-actions"), "changeSubscriptionStatusAction");
    await expect(run()).rejects.toThrow("GUARD");
    expect(state.seen).toEqual([["PLATFORM_SUPER_ADMIN"]]);
  }, 30_000);

  it.each(["seedDemoTenantAction", "resetDemoTenantAction"])("%s: solo el super administrador", async (name) => {
    const run = formed(() => import("@/lib/server/demo-actions"), name);
    await expect(run()).rejects.toThrow("GUARD");
    expect(state.seen).toEqual([["PLATFORM_SUPER_ADMIN"]]);
  }, 30_000);

  it.each([
    ["resetMfaByPlatformAction", () => import("@/lib/server/mfa-reset-actions")],
    ["changeOwnerEmailAction", () => import("@/lib/server/owner-access-actions")],
    ["resendOwnerAccessAction", () => import("@/lib/server/owner-access-actions")],
  ] as const)("%s: solo el super administrador", async (name, loader) => {
    const run = formed(loader, name);
    await expect(run()).rejects.toThrow("GUARD");
    expect(state.seen).toEqual([["PLATFORM_SUPER_ADMIN"]]);
  }, 30_000);

  it("la prioridad de un comentario: solo el equipo de la plataforma", async () => {
    const run = formed(() => import("@/lib/server/feedback-actions"), "changeFeedbackPriorityAction");
    await expect(run()).rejects.toThrow("GUARD");
    expect(state.seen).toEqual([["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]]);
  }, 30_000);

  it.each(["acknowledgeAlertAction", "closeAlertAction"])("%s: solo el equipo de la plataforma", async (name) => {
    const run = formed(() => import("@/lib/server/alert-actions"), name);
    await expect(run()).rejects.toThrow("GUARD");
    expect(state.seen).toEqual([["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]]);
  }, 30_000);

  it("publicar textos legales: solo el super administrador", async () => {
    const run = formed(() => import("@/lib/server/legal-actions"), "publishLegalDocumentAction");
    await expect(run()).rejects.toThrow("GUARD");
    expect(state.seen).toEqual([["PLATFORM_SUPER_ADMIN"]]);
  }, 30_000);
});

describe("exportaciones de dinero", () => {
  it.each(["finance", "billing", "billed"])("%s: además de entrar, hay que poder ver finanzas", async (kind) => {
    const run = request(() => import("@/app/api/t/[tenantSlug]/export/[kind]/route"), "GET", { kind });
    const allowed: string[] = [];
    for (const code of ORDER) {
      state.passAs = CODES[code]!;
      const response = (await run().catch(() => null)) as Response | null;
      // Con el módulo apagado, quien pasa el filtro de rol recibe 404; quien no, 403.
      if (response?.status === 404) allowed.push(code);
      else if (response) expect(response.status).toBe(403);
    }
    expect(allowed.join("")).toBe("OA");
  }, 30_000);
});

describe("exportaciones con permiso propio", () => {
  const run = (kind: string, code: string) => {
    state.passAs = CODES[code]!;
    return request(() => import("@/app/api/t/[tenantSlug]/export/[kind]/route"), "GET", { kind })().catch(() => null) as Promise<Response | null>;
  };

  it("los cargos de contenedor: quien ve contenedores (con el módulo apagado, 404)", async () => {
    const allowed: string[] = [];
    for (const code of ORDER) {
      if ((await run("container-charges", code))?.status === 404) allowed.push(code);
    }
    expect(allowed.join("")).toBe("OAMDS");
  }, 30_000);

  it.each(["M", "D", "S"])("la actividad de la empresa no la descarga %s", async (code) => {
    expect((await run("audit", code))?.status).toBe(403);
  }, 30_000);
});
