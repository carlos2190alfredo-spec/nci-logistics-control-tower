/**
 * Lista, SIN ESCRIBIR NADA, los documentos de cumplimiento «Pendiente» o «En revisión» antes de desplegar el bloqueo
 * por vencimiento (ADR-064): desde ese despliegue, los ya vencidos que marcan bloqueo impiden asignar.
 *
 * Uso (contra la base que indique DATABASE_URL): pnpm exec tsx scripts/list-pending-documents.ts
 */
import { PrismaClient } from "../src/generated/prisma";
import { computeExpiry, reconcileStatus } from "../src/lib/compliance/expiry";
import { eventDay } from "../src/lib/datetime";

async function main() {
  const db = new PrismaClient();
  try {
    const docs = await db.complianceDocument.findMany({
      where: { status: { in: ["PENDIENTE", "EN_REVISION"] } },
      orderBy: [{ tenantId: "asc" }, { expiresAt: "asc" }],
      include: { tenant: { select: { slug: true, isDemo: true } } },
    });
    const now = new Date();
    let willBlock = 0;
    for (const doc of docs) {
      const { derived } = computeExpiry({ expiresAt: doc.expiresAt, alertDaysBefore: doc.alertDaysBefore, now });
      const expired = reconcileStatus(doc.status, derived) === "VENCIDO";
      const effect = !doc.blocksDispatch ? "no bloquea" : expired ? "BLOQUEA al desplegar" : "bloqueará cuando venza";
      if (doc.blocksDispatch && expired) willBlock += 1;
      console.log(
        [
          doc.tenant.slug + (doc.tenant.isDemo ? " (demo)" : ""),
          doc.entityType,
          doc.entityId,
          doc.name,
          doc.expiresAt ? eventDay(doc.expiresAt) : "sin vencimiento",
          effect,
        ].join(" | "),
      );
    }
    console.log(`Sin verificar: ${docs.length}. Bloquearían al desplegar: ${willBlock}.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
