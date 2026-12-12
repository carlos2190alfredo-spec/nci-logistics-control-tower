import { getDb } from "@/lib/server/db";
import type { FreeTimeResult } from "@/lib/containers/free-time";
import { containerClocks, type ContainerClocks } from "@/lib/containers/clocks";
import type { Container } from "@/generated/prisma";

export type ContainerWithFreeTime = Container & { clocks: ContainerClocks; freeTime: FreeTimeResult | null };

/** Cada contenedor con sus relojes de demora y detención; `freeTime` es el que hay que mirar hoy. */
function withClocks<T extends Container>(container: T, now: Date) {
  const clocks = containerClocks(container, now);
  return { ...container, clocks, freeTime: clocks.current?.result ?? null };
}

/** Lista los contenedores del tenant con sus relojes calculados (determinista). */
export async function getContainers(
  tenantId: string,
  now: Date = new Date(),
): Promise<ContainerWithFreeTime[]> {
  const containers = await getDb().container.findMany({
    where: { tenantId },
    orderBy: [{ returnDeadline: "asc" }, { createdAt: "desc" }],
    take: 1000,
  });
  return containers.map((c) => withClocks(c, now));
}

/** Detalle de un contenedor con sus cargos y relojes. */
export async function getContainerDetail(tenantId: string, id: string, now: Date = new Date()) {
  const container = await getDb().container.findFirst({
    where: { id, tenantId },
    include: { charges: { orderBy: { createdAt: "desc" } } },
  });
  return container ? withClocks(container, now) : null;
}

export type ContainerCounts = {
  total: number;
  active: number;
  atRisk: number;
  accruing: number;
};

/** Métricas de cabecera para el dashboard de contenedores. */
export function summarizeContainers(rows: ContainerWithFreeTime[]): ContainerCounts {
  let active = 0;
  let atRisk = 0;
  let accruing = 0;
  for (const c of rows) {
    if (c.status === "EXPEDIENTE_CERRADO" || c.status === "CANCELADO") continue;
    active += 1;
    const risk = c.freeTime?.risk;
    if (risk === "RIESGO_PROXIMO" || risk === "RIESGO_ALTO") atRisk += 1;
    if (risk === "CARGO_ACUMULANDOSE") accruing += 1;
  }
  return { total: rows.length, active, atRisk, accruing };
}
