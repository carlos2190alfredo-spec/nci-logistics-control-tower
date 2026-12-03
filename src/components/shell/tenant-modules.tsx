"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { OptionalModuleKey } from "@/lib/modules";

/**
 * Módulos opcionales encendidos del tenant actual (ADR-039). Lo resuelve el layout del
 * tenant en el servidor; el menú solo lo usa para ocultar secciones apagadas.
 * Fuera del layout del tenant (plataforma) el valor es `null` y no se filtra nada.
 */
const TenantModulesContext = createContext<ReadonlySet<OptionalModuleKey> | null>(null);

export function TenantModulesProvider({ enabled, children }: { enabled: OptionalModuleKey[]; children: ReactNode }) {
  return <TenantModulesContext.Provider value={new Set(enabled)}>{children}</TenantModulesContext.Provider>;
}

export function useEnabledModules() {
  return useContext(TenantModulesContext);
}
