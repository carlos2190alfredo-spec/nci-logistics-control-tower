import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  evaluateAuditGate,
  type AuditAdvisory,
  type AuditException,
} from "./lib/audit-gate";

/** `pnpm security:audit`: falla ante vulnerabilidades HIGH o CRITICAL sin excepción vigente (ADR-060). */
const root = path.resolve(__dirname, "..");
const exceptions: AuditException[] = JSON.parse(
  readFileSync(
    path.join(root, "docs/dependency-audit-exceptions.json"),
    "utf8",
  ),
);

const run = spawnSync("pnpm", ["audit", "--prod", "--json"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
let report: { advisories?: Record<string, AuditAdvisory> };
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(
    "security:audit: no se pudo leer la respuesta de `pnpm audit` (¿sin red?). Se trata como fallo.",
  );
  console.error((run.stderr || run.stdout || "").slice(0, 500));
  process.exit(2);
}

const result = evaluateAuditGate(
  report.advisories ?? {},
  exceptions,
  new Date(),
);
console.log(
  `security:audit: ${result.accepted.length} aviso(s) HIGH/CRITICAL aceptados con motivo y fecha, ${result.blocking.length} sin excepción.`,
);
for (const b of result.blocking)
  console.error(
    `  BLOQUEA ${b.severity.toUpperCase()} ${b.id} ${b.module}: ${b.title}`,
  );
for (const e of result.expired)
  console.error(
    `  EXCEPCIÓN VENCIDA ${e.id} (${e.expires}): revisar y renovar con motivo.`,
  );
process.exit(result.ok ? 0 : 1);
