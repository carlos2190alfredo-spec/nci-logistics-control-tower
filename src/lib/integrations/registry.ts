import type { IntegrationConnectorType } from "@/generated/prisma";
import type { ConnectorMetadata, IntegrationProvider } from "./types";
import { DisabledGpsProvider } from "./disabled/gps";
import { DisabledWhatsAppProvider } from "./disabled/whatsapp";
import { DisabledCrmProvider } from "./disabled/crm";
import { DisabledBillingProvider } from "./disabled/billing";
import { DisabledAiProvider } from "./disabled/ai";

const providers = new Map<IntegrationConnectorType, IntegrationProvider>([
  ["GPS", new DisabledGpsProvider()],
  ["WHATSAPP", new DisabledWhatsAppProvider()],
  ["CRM", new DisabledCrmProvider()],
  ["BILLING", new DisabledBillingProvider()],
  ["AI", new DisabledAiProvider()],
]);

export function getProvider(type: IntegrationConnectorType): IntegrationProvider {
  const provider = providers.get(type);
  if (!provider) throw new Error(`Unknown integration type: ${type}`);
  return provider;
}

export function listProviders(): IntegrationProvider[] {
  return Array.from(providers.values());
}

/**
 * Conectores con un proveedor real detrás. Hoy ninguno: la sección se oculta y sus acciones se rechazan (ADR-068,
 * INT-09). Al construir uno, añadir su tipo aquí.
 */
export const CONNECTORS_WITH_PROVIDER: ReadonlySet<IntegrationConnectorType> = new Set();
export const INTEGRATIONS_AVAILABLE = CONNECTORS_WITH_PROVIDER.size > 0;

export function assertConnectorAvailable(type: IntegrationConnectorType): void {
  if (!CONNECTORS_WITH_PROVIDER.has(type)) throw new Error("Integración no disponible: todavía no tiene proveedor.");
}

export const CONNECTOR_CATALOG: ConnectorMetadata[] = [
  {
    type: "GPS",
    name: "GPS Telematico",
    description: "Seguimiento GPS de vehículos en tiempo real",
    version: "1.0.0",
    configSchema: [
      { key: "pollIntervalSeconds", label: "Intervalo de consulta (s)", type: "number", required: false, defaultValue: 30 },
    ],
    credentialKeys: ["apiKey", "apiSecret"],
  },
  {
    type: "WHATSAPP",
    name: "WhatsApp Cloud",
    description: "Notificaciones via WhatsApp Business Cloud API",
    version: "1.0.0",
    configSchema: [
      { key: "phoneNumberId", label: "ID del número de teléfono", type: "string", required: true },
    ],
    credentialKeys: ["accessToken"],
  },
  {
    type: "CRM",
    name: "CRM Externo",
    description: "Sincronización con CRM externo",
    version: "1.0.0",
    configSchema: [
      { key: "baseUrl", label: "URL base del CRM", type: "string", required: true },
    ],
    credentialKeys: ["apiKey"],
  },
  {
    type: "BILLING",
    name: "Facturación Electrónica",
    description: "Emisión de facturas electrónicas",
    version: "1.0.0",
    configSchema: [
      { key: "fiscalId", label: "RUC / NIT", type: "string", required: true },
    ],
    credentialKeys: ["apiKey", "certificatePassword"],
  },
  {
    type: "EMAIL",
    name: "Email SMTP",
    description: "Envio de correos via SMTP externo",
    version: "1.0.0",
    configSchema: [
      { key: "host", label: "Servidor SMTP", type: "string", required: true },
      { key: "port", label: "Puerto", type: "number", required: true, defaultValue: 587 },
      { key: "fromAddress", label: "Correo remitente", type: "string", required: true },
    ],
    credentialKeys: ["username", "password"],
  },
  {
    type: "AI",
    name: "Motor IA",
    description: "Recomendaciones basadas en reglas deterministas",
    version: "1.0.0",
    configSchema: [],
    credentialKeys: [],
  },
  {
    type: "WEBHOOKS",
    name: "Webhooks",
    description: "Notificaciones a endpoints externos via webhook",
    version: "1.0.0",
    configSchema: [],
    credentialKeys: [],
  },
];
