import { getDb } from "@/lib/server/db";
import { containerSearchWhere } from "@/lib/server/list-search";
import type { FreeTimeResult } from "@/lib/containers/free-time";
import { containerClocks, type ContainerClocks } from "@/lib/containers/clocks";
import { pageBounds } from "@/lib/pagination/parse";
import type { Container, ContainerStatus } from "@/generated/prisma";

export type ContainerWithFreeTime = Container & { clocks: ContainerClocks; freeTime: FreeTimeResult | null };

/** Cada contenedor con sus relojes de demora y detención; `freeTime` es el que hay que mirar hoy. */
function withClocks<T extends Container>(container: T, now: Date) {
  const clocks = containerClocks(container, now);
  return { ...container, clocks, freeTime: clocks.current?.result ?? null };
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

const CLOSED_STATUSES: ContainerStatus[] = ["EXPEDIENTE_CERRADO", "CANCELADO"];

/** Cifras de cabecera sobre TODOS los contenedores de la empresa; de los abiertos solo se leen sus relojes. */
export async function getContainerCounts(tenantId: string, now: Date = new Date()): Promise<ContainerCounts> {
  const db = getDb();
  const [total, open] = await Promise.all([
    db.container.count({ where: { tenantId } }),
    db.container.findMany({
      where: { tenantId, status: { notIn: CLOSED_STATUSES } },
      select: {
        status: true,
        availableAt: true,
        gateOutAt: true,
        emptyReturnedAt: true,
        freeDays: true,
        demurrageFreeDays: true,
        detentionFreeDays: true,
      },
    }),
  ]);
  let atRisk = 0;
  let accruing = 0;
  for (const container of open) {
    const risk = containerClocks(container, now).current?.result?.risk;
    if (risk === "RIESGO_PROXIMO" || risk === "RIESGO_ALTO") atRisk += 1;
    if (risk === "CARGO_ACUMULANDOSE") accruing += 1;
  }
  return { total, active: open.length, atRisk, accruing };
}

/** Abiertos con un límite de retiro o de devolución pendiente en los próximos `daysAhead` días, para «Requiere atención». */
export async function getContainerDeadlines(tenantId: string, daysAhead: number, now: Date = new Date()) {
  // Dos días de margen: el corte fino, por días de Panamá, lo hace `buildAttentionItems`.
  const until = new Date(now.getTime() + (daysAhead + 2) * 86_400_000);
  return getDb().container.findMany({
    where: {
      tenantId,
      status: { notIn: CLOSED_STATUSES },
      OR: [
        { pickupDeadline: { lte: until }, gateOutAt: null },
        { returnDeadline: { lte: until }, emptyReturnedAt: null },
      ],
    },
    select: {
      id: true,
      reference: true,
      containerNumber: true,
      status: true,
      pickupDeadline: true,
      returnDeadline: true,
      gateOutAt: true,
      emptyReturnedAt: true,
    },
    orderBy: [{ returnDeadline: "asc" }, { id: "asc" }],
    take: 200,
  });
}

/**
 * Una página del listado con sus relojes; `counts` son los de la empresa (ADR-069) y `total` el de la lista, que con
 * búsqueda es el de las coincidencias.
 */
export async function getContainersPage(tenantId: string, requested: number, now: Date = new Date(), search = "") {
  const counts = await getContainerCounts(tenantId, now);
  const where = search ? { tenantId, AND: [await containerSearchWhere(tenantId, search)] } : { tenantId };
  const total = search ? await getDb().container.count({ where }) : counts.total;
  const { skip, take, ...bounds } = pageBounds(total, requested);
  const rows = await getDb().container.findMany({
    where,
    orderBy: [{ returnDeadline: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
  });
  return { rows: rows.map((container) => withClocks(container, now)), counts, total, ...bounds };
}
