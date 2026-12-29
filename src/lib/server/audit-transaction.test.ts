import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Un cambio y su constancia en la auditoría se confirman juntos: `audit(entrada, tx)` dentro de la transacción del
 * cambio. Esta prueba lee el código de `src/` y falla si aparece una llamada sin `tx` que no esté en estas listas,
 * cada una con su motivo. Que un fallo al auditar revierta de verdad el cambio lo prueba
 * `tests/db/audit-rollback.db.test.ts`.
 */

/** Constancias que van FUERA de una transacción a propósito. Clave: `archivo · acción`. */
const OUTSIDE_TRANSACTION: Record<string, string> = {
  // Intentos rechazados: no hay cambio que revertir y la constancia debe quedar aunque todo lo demás falle.
  'lib/server/account-actions.ts · "auth.password_change_failed"': "intento fallido",
  'lib/server/customer-user-actions.ts · "customer_user.grant_rejected"': "intento rechazado",
  'lib/server/delivery-sync.ts · "offline.payload_tampered"': "intento rechazado",
  'lib/server/mfa-actions.ts · "mfa.recovery_code_failed"': "intento fallido",
  'lib/server/mfa-reset-actions.ts · "mfa.reset_denied"': "intento rechazado",
  'lib/server/mfa-actions.ts · "mfa.login_code_failed"': "intento fallido",
  'lib/server/mfa-actions.ts · "mfa.reauth_failed"': "intento fallido",
  'lib/server/offline-sync.ts · "offline.payload_tampered"': "intento rechazado",
  'lib/server/passkey-actions.ts · "mfa.reauth_failed"': "intento fallido",
  'lib/server/passkey-actions.ts · "mfa.login_passkey_failed"': "intento fallido",
  'lib/server/sync-actions/processor.ts · "sync.action.payload_tampered"': "intento rechazado",
  'lib/server/tenant-user-actions.ts · "user.change_denied"': "intento rechazado",
  'lib/server/tenant-user-actions.ts · "user.create_denied_account_exists"': "intento rechazado",
  // Efectos externos: el correo ya salió o ya falló; lo que se cambió antes tiene su propia constancia en su `tx`.
  'lib/server/customer-user-actions.ts · "customer_user.welcome_email_failed"': "correo, efecto externo",
  'lib/server/customer-user-actions.ts · mail.ok ? "customer_user.resend" : "customer_user.welcome_email_failed"': "correo, efecto externo",
  'lib/server/invitation-actions.ts · "invitation.email_failed"': "correo, efecto externo",
  'lib/server/tenant-actions.ts · "tenant.welcome_email_failed"': "correo, efecto externo",
  'lib/server/owner-access-actions.ts · "tenant.welcome_email_failed"': "correo, efecto externo",
  'lib/server/owner-access-actions.ts · welcome.ok ? "tenant.owner_access_resend" : "tenant.welcome_email_failed"': "correo, efecto externo",
  'lib/server/tenant-user-actions.ts · "user.welcome_email_failed"': "correo, efecto externo",
  // Descargas: no cambian datos.
  'app/api/t/[tenantSlug]/compliance/[documentId]/photo/route.ts · "compliance.document.photo_view"': "descarga",
  'app/api/t/[tenantSlug]/compliance/report.pdf/route.ts · "compliance.report.pdf"': "descarga",
  'app/api/t/[tenantSlug]/documents/[documentId]/route.ts · "document.download"': "descarga",
  'app/api/t/[tenantSlug]/evidence/[documentId]/route.ts · "evidence.view"': "descarga",
  'app/api/t/[tenantSlug]/export/[kind]/route.ts · "export.csv"': "descarga",
  'app/api/t/[tenantSlug]/finance/report.pdf/route.ts · "finance.report.pdf"': "descarga",
  'app/api/t/[tenantSlug]/proof/[tripId]/route.ts · "proof.download"': "descarga",
  'lib/server/record-photo-response.ts · container ? "container.photo.view" : "hazmat.photo.view"': "descarga",
  // La propia envoltura de los cortes de acceso (abajo).
  "lib/server/audit.ts · (entrada de auditAccessCut)": "envoltura",
};

/** Cortes que la persona hace sobre lo suyo: no se revierten si la constancia falla (`auditAccessCut`). */
const ACCESS_CUTS = [
  'lib/server/ai-actions.ts · "ai.external_consent.revoke"',
  'lib/server/auth.ts · "auth.logout"',
  'lib/server/auth.ts · "auth.sessions.revoke_all"',
  'lib/server/auth.ts · "auth.sessions.revoke_one"',
  'lib/server/auth.ts · "auth.sessions.revoke_others"',
  'lib/server/driver-position-actions.ts · "driver_position.consent.revoke"',
  'lib/server/live-location-actions.ts · "live_position.consent.revoke"',
  'lib/server/live-location-actions.ts · "live_position.device.remove"',
  'lib/server/live-location-actions.ts · "live_position.sharing.pause"',
  'lib/server/passkeys.ts · "mfa.passkey_removed"',
];

const SRC = path.resolve(__dirname, "../..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "generated" || name === "node_modules") return [];
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** El texto de la acción: la propiedad `action` del objeto, o el primer texto si la entrada la arma una función. */
function actionOf(argument: ts.Expression | undefined, source: ts.SourceFile): string {
  if (argument && ts.isObjectLiteralExpression(argument)) {
    for (const property of argument.properties) {
      if (ts.isPropertyAssignment(property) && property.name.getText(source) === "action") {
        return property.initializer.getText(source);
      }
    }
  }
  if (argument && ts.isCallExpression(argument)) {
    const literal = argument.arguments.find(ts.isStringLiteral);
    if (literal) return literal.getText(source);
  }
  return "";
}

type Call = { key: string; callee: string; client: string | null };

function auditCalls(): Call[] {
  const calls: Call[] = [];
  for (const file of walk(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const relative = path.relative(SRC, file);
    // `const entry = {...}` seguido de `audit({ ...entry, action })` o `audit(entry, tx)`.
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(source);
        if (callee === "audit" || callee === "auditAccessCut" || callee.endsWith(".auditLog.create")) {
          const [input, client] = node.arguments;
          const action = actionOf(input, source);
          const key =
            relative === "lib/server/audit.ts" && callee === "audit"
              ? `${relative} · (entrada de auditAccessCut)`
              : `${relative} · ${action || input?.getText(source)}`;
          calls.push({ key, callee, client: client ? client.getText(source) : null });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return calls;
}

const calls = auditCalls();

describe("la auditoría entra en la misma transacción que el cambio", () => {
  it("la lectura del código encuentra las llamadas (la prueba no está vacía)", () => {
    expect(calls.filter((c) => c.callee === "audit").length).toBeGreaterThan(100);
  });

  it("toda llamada a audit() sin `tx` está en la lista revisada", () => {
    const offenders = calls
      .filter((c) => c.callee === "audit" && c.client !== "tx" && !(c.key in OUTSIDE_TRANSACTION))
      // La entrada ya armada (`audit(entry, tx)`) lleva `tx`; sin él cae aquí con su texto.
      .map((c) => c.key);
    expect(offenders).toEqual([]);
  });

  it("la lista no conserva entradas que ya no existen", () => {
    const present = new Set(calls.filter((c) => c.callee === "audit" && c.client !== "tx").map((c) => c.key));
    expect(Object.keys(OUTSIDE_TRANSACTION).filter((key) => !present.has(key))).toEqual([]);
  });

  it("auditAccessCut() solo se usa en los cortes revisados", () => {
    const used = [...new Set(calls.filter((c) => c.callee === "auditAccessCut").map((c) => c.key))].sort();
    expect(used).toEqual([...ACCESS_CUTS].sort());
  });

  // La del POD va en un `$transaction([...])` junto al cambio del documento.
  it("nadie escribe en audit_logs saltándose audit(), salvo la regeneración del POD dentro de su transacción", () => {
    const direct = calls.filter((c) => c.callee.endsWith(".auditLog.create")).map((c) => `${c.key.split(" · ")[0]} ${c.callee}`);
    expect(direct.sort()).toEqual(["lib/server/audit.ts tx.auditLog.create", "lib/server/pod-regeneration.ts db.auditLog.create"]);
  });
});

const insert = vi.fn();
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ auditLog: { create: insert } }) }));

describe("qué pasa cuando no se puede escribir la constancia", () => {
  // Con llaves: una función devuelta por beforeEach se ejecutaría como limpieza.
  beforeEach(() => {
    insert.mockReset().mockRejectedValue(new Error("sin base de datos"));
  });
  const entry = { action: "auth.logout", entity: "Session", actorId: "user-1" };

  it("audit() propaga el fallo: la transacción que la contiene se revierte", async () => {
    const { audit } = await import("./audit");
    await expect(audit(entry)).rejects.toThrow("sin base de datos");
  });

  it("auditAccessCut() no lo propaga: el corte ya hecho se mantiene", async () => {
    const { auditAccessCut } = await import("./audit");
    await expect(auditAccessCut(entry)).resolves.toBeUndefined();
    expect(insert).toHaveBeenCalledTimes(1);
  });
});
