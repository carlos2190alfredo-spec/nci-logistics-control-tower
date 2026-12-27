/**
 * Matriz de permisos del tenant: la ÚNICA fuente de quién puede hacer qué (AUTZ-07, ADR-083).
 *
 * Páginas, acciones, APIs, reglas de dominio, menú y botones preguntan aquí por un permiso; nadie escribe
 * su propia lista de roles (`src/lib/server/role-lists.test.ts` lo impide). Para cambiar quién puede hacer
 * algo se cambia una fila de esta tabla. Puro: sin base de datos, para usarse en servidor y en componentes.
 *
 * Fuera de esta matriz: la jerarquía entre usuarios (`membership-rules.ts`), los roles de cliente y de
 * plataforma, y «el conductor solo ve lo suyo», que es un filtro de datos y no un permiso.
 */
import type { TenantRole } from "@/generated/prisma";

const OWNER = "TENANT_OWNER";
const ADMIN = "TENANT_ADMIN";
const OPS = "OPERATIONS_MANAGER";
const DISPATCH = "DISPATCHER";
const SAFETY = "SAFETY_MANAGER";
const DRIVER = "DRIVER";

const PERMISSION_MAP = {
  // --- Vista general y configuración de la empresa ---
  "tenant.view": [OWNER, ADMIN, OPS, DISPATCH, SAFETY],
  "tenant.settings.edit": [OWNER, ADMIN],
  // Panel de administración de la empresa y sus pantallas de cuentas, seguridad y auditoría.
  "tenant.admin.view": [OWNER, ADMIN],
  "tenant.users.view": [OWNER, ADMIN],
  "tenant.users.manage": [OWNER, ADMIN],
  "tenant.users.invite": [OWNER, ADMIN],
  "tenant.security.view": [OWNER, ADMIN],
  "tenant.activity.view": [OWNER, ADMIN],
  "tenant.integrations.view": [OWNER, ADMIN],
  "tenant.integrations.manage": [OWNER],

  // --- Solicitudes y viajes ---
  // Revisar, aceptar, rechazar o pedir información de una solicitud del cliente.
  "tenant.requests.manage": [OWNER, OPS, DISPATCH],
  // Crear viajes desde operaciones (pedidos por teléfono, WhatsApp o correo; ADR-038).
  "tenant.trips.create": [OWNER, OPS, DISPATCH],
  "tenant.trips.schedule": [OWNER, DISPATCH],
  "tenant.trips.assign": [OWNER, ADMIN, OPS, DISPATCH],
  "tenant.trips.reassignInRoute": [OWNER, ADMIN, OPS, DISPATCH],
  "tenant.trips.reschedule": [OWNER, ADMIN, OPS, DISPATCH],
  "tenant.trips.eta": [OWNER, OPS, DISPATCH],
  // Puerta de entrada del cambio de estado genérico; qué cambio puede hacer cada rol lo dice la máquina de estados.
  "tenant.trips.transition": [OWNER, ADMIN, OPS, DISPATCH, SAFETY, DRIVER],
  // Entrega fallida, reintento y cancelación antes de cargar.
  "tenant.trips.exception": [OWNER, ADMIN, OPS, DISPATCH],
  // Cancelar con la carga ya subida implica devolver mercancía: solo mandos.
  "tenant.trips.cancelLate": [OWNER, ADMIN, OPS],
  "tenant.trips.close": [OWNER, OPS],

  // --- App y teléfono del conductor ---
  // Abrir la app del conductor, subir desde ella y avanzar los pasos del viaje.
  "tenant.driverApp.use": [OWNER, DISPATCH, DRIVER],
  // Datos que salen del teléfono del propio conductor: consentimientos, posición y telemetría.
  "tenant.driverDevice.share": [DRIVER],

  // --- Entrega y evidencia ---
  "tenant.evidence.markPending": [OWNER, OPS, DRIVER],
  // Registrar la entrega es del conductor (o del despacho desde su misma pantalla); quien la aprueba no la registra.
  "tenant.evidence.submit": [OWNER, DISPATCH, DRIVER],
  "tenant.evidence.approve": [OWNER, ADMIN, OPS],
  // Fotos, archivos y firma de la entrega (ADR-059): datos de terceros; solo mando operativo.
  "tenant.evidence.view": [OWNER, ADMIN, OPS],
  // Adjuntar a un viaje fotos de documentos (albarán, BL) desde operaciones: quien además puede abrirlas.
  "tenant.trips.attach": [OWNER, ADMIN, OPS],

  // --- Incidentes, ruta y ayudas de despacho ---
  "tenant.incidents.report": [OWNER, ADMIN, OPS, DISPATCH, SAFETY, DRIVER],
  "tenant.incidents.followUp": [OWNER, ADMIN, OPS, DISPATCH],
  "tenant.routes.manage": [OWNER, ADMIN, OPS, DISPATCH],
  "tenant.driverSuggestions.manage": [OWNER, ADMIN, OPS, DISPATCH],
  // Seguimiento para el cliente final (ADR-043): crear y revocar enlaces y avisar por correo a un tercero.
  "tenant.tracking.manage": [OWNER, ADMIN, OPS, DISPATCH],
  // Posición del conductor al cambiar de estado (ADR-044): dato personal; solo mando operativo.
  "tenant.driverPosition.view": [OWNER, ADMIN, OPS],
  // Ubicación en vivo durante un viaje (ADR-073): dato personal. El despachador, pendiente del dueño.
  "tenant.livePosition.view": [OWNER, ADMIN, OPS],

  // --- Clientes, flota, conductores y módulos ---
  // Catálogos base (clientes, flota, lugares, tipos de servicio; ADR-038).
  "tenant.catalogs.view": [OWNER, ADMIN, OPS, DISPATCH, SAFETY],
  "tenant.catalogs.manage": [OWNER, ADMIN, OPS],
  // Acceso de usuarios externos (portal del cliente): solo roles con MFA obligatorio.
  "tenant.customers.portal": [OWNER, ADMIN],
  "tenant.drivers.view": [OWNER, ADMIN, OPS],
  "tenant.drivers.manage": [OWNER, ADMIN, OPS],
  "tenant.compliance.view": [OWNER, ADMIN, OPS, SAFETY],
  "tenant.compliance.manage": [OWNER, ADMIN, SAFETY],
  "tenant.compliance.verify": [OWNER, ADMIN, SAFETY],
  "tenant.containers.view": [OWNER, ADMIN, OPS, DISPATCH, SAFETY],
  "tenant.containers.manage": [OWNER, ADMIN, OPS, DISPATCH],
  "tenant.hazmat.view": [OWNER, ADMIN, OPS, DISPATCH, SAFETY],
  "tenant.hazmat.manage": [OWNER, ADMIN, OPS, SAFETY],
  // Aprobar el despacho de carga peligrosa: solo mando y seguridad.
  "tenant.hazmat.approve": [OWNER, ADMIN, SAFETY],
  "tenant.maintenance.view": [OWNER, ADMIN, OPS, SAFETY],
  "tenant.maintenance.manage": [OWNER, ADMIN, OPS],
  // El motivo de una excepción de despacho es interno.
  "tenant.exceptions.view": [OWNER, ADMIN, OPS, SAFETY],
  "tenant.exceptions.approve": [OWNER, ADMIN, SAFETY],
  // Rentabilidad, costos, ingresos, tarifas y facturas: datos comerciales sensibles.
  "tenant.finance.view": [OWNER, ADMIN],
  "tenant.finance.manage": [OWNER, ADMIN],

  // --- Inteligencia y feedback ---
  "tenant.copilot.use": [OWNER, ADMIN, OPS],
  "tenant.copilot.summarizeFeedback": [OWNER, ADMIN],
  "tenant.insights.view": [OWNER, ADMIN, OPS],
  "tenant.recommendations.view": [OWNER, ADMIN, OPS],
  "tenant.recommendations.manage": [OWNER, ADMIN, OPS],
  // Encender o apagar el motor y generar recomendaciones.
  "tenant.ai.manage": [OWNER, ADMIN],
  // Permitir que un proveedor externo de IA reciba datos de la empresa.
  "tenant.ai.externalConsent": [OWNER],
  "tenant.feedback.submit": [OWNER, ADMIN, OPS],
  "tenant.feedback.view": [OWNER, ADMIN, OPS],
  "tenant.feedback.manage": [OWNER, ADMIN, OPS],
} as const satisfies Record<string, readonly TenantRole[]>;

export type TenantPermission = keyof typeof PERMISSION_MAP;

export const TENANT_PERMISSIONS = Object.keys(PERMISSION_MAP) as TenantPermission[];

export function getRolesForPermission(permission: TenantPermission): TenantRole[] {
  return [...(PERMISSION_MAP[permission] ?? [])];
}

export function hasPermission(role: TenantRole, permission: TenantPermission): boolean {
  return getRolesForPermission(permission).includes(role);
}

export function getPermissionsForRole(role: TenantRole): TenantPermission[] {
  return TENANT_PERMISSIONS.filter((permission) => hasPermission(role, permission));
}

/** Roles de tenant que deben tener MFA verificado para operar (propietario y administrador). */
export const MFA_REQUIRED_TENANT_ROLES: readonly TenantRole[] = ["TENANT_OWNER", "TENANT_ADMIN"];

/**
 * Pantalla de inicio de cada rol dentro del tenant. Quien no tiene `tenant.view`
 * (el conductor) aterriza en su app y no en el centro de control; cualquier otro
 * rol sin vista operativa vuelve al login en lugar de entrar en un bucle.
 */
export function tenantHomePath(tenantSlug: string, role: TenantRole): string {
  if (hasPermission(role, "tenant.view")) return `/t/${tenantSlug}`;
  if (hasPermission(role, "tenant.driverApp.use")) return `/t/${tenantSlug}/driver`;
  return "/login";
}

export type TenantAccessDenialReason =
  | "TENANT_INACTIVE"
  | "NO_MEMBERSHIP"
  | "CUSTOMER_ONLY"
  | "ROLE_DENIED"
  | "MFA_REQUIRED";

export type TenantAccessDecision = { ok: true } | { ok: false; reason: TenantAccessDenialReason };

/**
 * Regla unica de acceso a un tenant, sin I/O. La comparten las paginas
 * (`requireTenantRole`, que redirige) y los endpoints API (que responden 403),
 * de modo que ambos exigen lo mismo: tenant ACTIVO, membresia activa, rol
 * permitido y MFA verificado para los roles que lo requieren.
 */
export function evaluateTenantAccess(input: {
  tenantActive: boolean;
  /** Rol de la membresia activa del usuario en el tenant, o null si no tiene. */
  role: TenantRole | null;
  /** true si el usuario es cliente (portal) activo de este mismo tenant. */
  hasCustomerMembership: boolean;
  /** Si se omite, cualquier rol de tenant es aceptable. */
  allowedRoles?: readonly TenantRole[];
  mfaVerified: boolean;
}): TenantAccessDecision {
  if (!input.tenantActive) return { ok: false, reason: "TENANT_INACTIVE" };
  if (!input.role) {
    return { ok: false, reason: input.hasCustomerMembership ? "CUSTOMER_ONLY" : "NO_MEMBERSHIP" };
  }
  if (input.allowedRoles && !input.allowedRoles.includes(input.role)) {
    return { ok: false, reason: "ROLE_DENIED" };
  }
  if (MFA_REQUIRED_TENANT_ROLES.includes(input.role) && !input.mfaVerified) {
    return { ok: false, reason: "MFA_REQUIRED" };
  }
  return { ok: true };
}

/** Destino de redireccion para una pagina cuando el acceso al tenant fue denegado. */
export function tenantAccessRedirect(
  reason: TenantAccessDenialReason,
  tenantSlug: string,
  role: TenantRole | null,
): string {
  switch (reason) {
    case "CUSTOMER_ONLY":
      return `/t/${tenantSlug}/portal`;
    case "ROLE_DENIED":
      return role ? tenantHomePath(tenantSlug, role) : "/login";
    case "MFA_REQUIRED":
      return "/account/security/mfa/setup";
    default:
      return "/login";
  }
}
