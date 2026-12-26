"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { OptionalModuleKey } from "@/lib/modules";

/**
 * Módulos opcionales del tenant actual (ADR-039): los encendidos y los que su plan no incluye (AUTZ-06). Lo resuelve
 * el layout del tenant en el servidor; el menú solo oculta las secciones apagadas y marca las no contratadas.
 * Fuera del layout del tenant (plataforma) el valor es `null` y no se filtra nada.
 */
const TenantModulesContext = createContext<{
  enabled: ReadonlySet<OptionalModuleKey>;
  notInPlan: ReadonlySet<OptionalModuleKey>;
} | null>(null);

export function TenantModulesProvider({
  enabled,
  notInPlan = [],
  children,
}: {
  enabled: OptionalModuleKey[];
  notInPlan?: OptionalModuleKey[];
  children: ReactNode;
}) {
  return (
    <TenantModulesContext.Provider value={{ enabled: new Set(enabled), notInPlan: new Set(notInPlan) }}>
      {children}
    </TenantModulesContext.Provider>
  );
}

export function useTenantModules() {
  return useContext(TenantModulesContext);
}
