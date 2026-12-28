import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { TENANT_PERMISSIONS } from "@/lib/domain/tenant-permissions";

/**
 * AUTZ-07 (ADR-083): los permisos se definen solo en `src/lib/domain/tenant-permissions.ts`.
 * Si esta prueba falla, no añada la lista: use un permiso de la matriz (o cree uno allí).
 */
const SRC = path.resolve(__dirname, "../..");
const MATRIX = "lib/domain/tenant-permissions.ts";
const TENANT_ROLES = [
  "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER",
  "SUPERVISOR", "FINANCE", "COMPLIANCE", "MAINTENANCE", "CUSTOMER_SERVICE", "AUDITOR",
];

/** Listas que no son un permiso, con su motivo. */
const LISTS_ALLOWED: Record<string, string> = {
  "lib/server/invitation-rules.ts": "roles que se pueden asignar al invitar",
  "lib/server/tenant-user-actions.ts": "valores aceptados por el formulario de usuario",
};
/** Comparaciones con un rol concreto que son jerarquía entre usuarios, fuera de la matriz. */
const COMPARISONS_ALLOWED: Record<string, string> = {
  "lib/server/membership-rules.ts": "quién puede cambiar a quién",
  "app/t/[tenantSlug]/admin/users/[membershipId]/edit/page.tsx": "solo un propietario ofrece el rol propietario",
};
/** Los dos archivos donde viven las guardas; el resto pide un permiso, no una lista. */
const GUARD_FILES = ["lib/server/auth.ts", "lib/server/api-tenant.ts"];

const isRole = (node: ts.Node): node is ts.StringLiteral => ts.isStringLiteral(node) && TENANT_ROLES.includes(node.text);

export function findRoleRules(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);

  const visit = (node: ts.Node) => {
    if (ts.isArrayLiteralExpression(node) && node.elements.some(isRole) && !LISTS_ALLOWED[file]) {
      report(node, "lista de roles");
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !GUARD_FILES.includes(file)) {
      const name = node.expression.text;
      if (name === "requireTenantRole" || name === "getApiTenantAccess") report(node, `${name}: use la versión por permiso`);
    }
    // «DRIVER» suelto es el filtro «el conductor solo ve lo suyo», no un permiso.
    const comparesRole = (side: ts.Node) => isRole(side) && side.text !== "DRIVER";
    if (ts.isBinaryExpression(node) && (comparesRole(node.left) || comparesRole(node.right)) && !COMPARISONS_ALLOWED[file]) {
      const operator = node.operatorToken.kind;
      if (operator === ts.SyntaxKind.EqualsEqualsEqualsToken || operator === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        report(node, "comparación con un rol concreto");
      }
    }
    if (ts.isCaseClause(node) && isRole(node.expression)) report(node, "case sobre un rol");
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const files = sources(SRC).map((full) => ({ file: path.relative(SRC, full).split(path.sep).join("/"), source: readFileSync(full, "utf8") }));

describe("la matriz de permisos es la única fuente", () => {
  it("nadie escribe su propia regla de roles fuera de la matriz", () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.filter(({ file }) => file !== MATRIX).flatMap(({ file, source }) => findRoleRules(file, source))).toEqual([]);
    // Recorre todo `src`: con la máquina cargada pasa de los 5 s por defecto.
  }, 30_000);

  it("la comprobación sí detecta lo que prohíbe", () => {
    const bad = `
      const ROLES = ["TENANT_OWNER", "DISPATCHER"];
      await requireTenantRole(slug, ROLES);
      if (role === "OPERATIONS_MANAGER") {}
      switch (role) { case "SAFETY_MANAGER": break; }
      if (role === "DRIVER") {}
      const options = [{ value: "TENANT_ADMIN" }];
    `;
    expect(findRoleRules("app/x.tsx", bad).map((line) => line.split(" ")[0])).toEqual(["app/x.tsx:2", "app/x.tsx:3", "app/x.tsx:4", "app/x.tsx:5"]);
  });

  it("cada permiso de la matriz se consulta en algún sitio", () => {
    const code = files.filter(({ file }) => file !== MATRIX).map(({ source }) => source).join("\n");
    expect(TENANT_PERMISSIONS.filter((permission) => !code.includes(`"${permission}"`))).toEqual([]);
  });
});
