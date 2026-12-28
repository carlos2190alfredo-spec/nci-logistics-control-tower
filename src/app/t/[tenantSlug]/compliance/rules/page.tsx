import Link from "next/link";
import { ListChecks, Pencil, Plus } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  Collapsible,
  ConfirmSubmit,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
} from "@/components/ui";
import { RULE_ENTITY_TYPES, ruleApplies } from "@/lib/compliance/rules";
import { eventDay } from "@/lib/datetime";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { isUuid } from "@/lib/ids";
import { requireTenantPermission } from "@/lib/server/auth";
import {
  createComplianceRuleAction,
  setComplianceRuleActiveAction,
  updateComplianceRuleAction,
} from "@/lib/server/compliance-rule-actions";
import { getDb } from "@/lib/server/db";
import { requireModuleEnabled } from "@/lib/server/modules";
import { complianceEntityLabel, complianceSeverityLabel, complianceSeverityTone } from "@/lib/ui/compliance";
import { tenantRoleLabel } from "@/lib/ui/status";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { formatEventDay } from "@/lib/utils";
import type { ComplianceEntityType, ComplianceRule } from "@/generated/prisma";

export const metadata = { title: "Reglas de documentos" };

export const dynamic = "force-dynamic";

/** Datos de una regla, iguales al crearla y al editarla. */
function RuleFields({ rule, documentTypes }: { rule?: ComplianceRule; documentTypes: string[] }) {
  return (
    <>
      <Field defaultValue={rule?.name} label="Nombre de la regla" maxLength={160} name="name" placeholder="Licencia de cada conductor" />
      <SelectField defaultValue={rule?.entityType ?? "CONDUCTOR"} label="Aplica a" name="entityType">
        {RULE_ENTITY_TYPES.map((type) => (
          <option key={type} value={type}>
            {complianceEntityLabel[type]}
          </option>
        ))}
      </SelectField>
      <Field
        defaultValue={rule?.documentType ?? ""}
        help="Escríbalo igual que en el registro del documento."
        label="Tipo de documento exigido"
        list="rule-document-types"
        maxLength={80}
        name="documentType"
        placeholder="Licencia"
      />
      <datalist id="rule-document-types">
        {documentTypes.map((type) => (
          <option key={type} value={type} />
        ))}
      </datalist>
      <SelectField defaultValue={rule?.severity ?? "MEDIA"} label="Severidad" name="severity">
        {Object.entries(complianceSeverityLabel).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <Field defaultValue={rule?.authority ?? ""} label="Autoridad" maxLength={120} name="authority" required={false} />
      <Field defaultValue={rule?.sourceUrl ?? ""} label="Enlace a la fuente" maxLength={500} name="sourceUrl" placeholder="https://…" required={false} type="url" />
      <Field defaultValue={rule?.verifiedAt ? eventDay(rule.verifiedAt) : ""} label="Fecha de verificación" name="verifiedAt" required={false} type="date" />
      <Field
        defaultValue={rule?.effectiveFrom ? eventDay(rule.effectiveFrom) : ""}
        help="Vacío: vale desde ya."
        label="Vigente desde"
        name="effectiveFrom"
        required={false}
        type="date"
      />
      <label className="flex items-center gap-2 text-sm text-foreground sm:col-span-2">
        <input className="size-4 rounded border-border accent-primary" defaultChecked={rule?.blocks} name="blocks" type="checkbox" />
        Bloquea la asignación si falta el documento
      </label>
      <div className="sm:col-span-2">
        <TextArea defaultValue={rule?.notes ?? ""} label="Notas" name="notes" />
      </div>
    </>
  );
}

export default async function ComplianceRulesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.view");
  await requireModuleEnabled(tenant.id, "compliance");
  const canManage = hasPermission(membership.role, "tenant.compliance.manage");

  const db = getDb();
  const [rules, used] = await Promise.all([
    db.complianceRule.findMany({ where: { tenantId: tenant.id }, orderBy: [{ active: "desc" }, { name: "asc" }, { id: "asc" }] }),
    canManage
      ? db.complianceDocument.findMany({ where: { tenantId: tenant.id }, distinct: ["documentType"], select: { documentType: true }, orderBy: { documentType: "asc" } })
      : [],
  ]);
  const documentTypes = used.map((doc) => doc.documentType);
  const query = await searchParams;
  // La regla que se edita sale de la lista de esta empresa: un id ajeno no abre nada.
  const editing = canManage && typeof query.editar === "string" && isUuid(query.editar) ? rules.find((rule) => rule.id === query.editar) : undefined;
  const now = new Date();

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Cumplimiento", href: `/t/${tenantSlug}/compliance` },
            { label: "Reglas" },
          ]}
          description="Qué documento debe tener vigente cada conductor, vehículo o equipo."
          title="Reglas de documentos"
        />

        <p className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
          Las reglas las define su empresa. La herramienta no trae requisitos legales, no comprueba la fuente y no constituye
          asesoría legal: valide cada requisito con la autoridad que corresponda.
        </p>

        {canManage ? (
          <Collapsible icon={<Plus />} summary="Nueva regla" tone="default">
            <ServerForm action={createComplianceRuleAction.bind(null, tenantSlug)} className="grid gap-3 sm:grid-cols-2" testId="rule-create">
              <RuleFields documentTypes={documentTypes} />
              <div className="sm:col-span-2">
                <SubmitButton>Crear regla</SubmitButton>
              </div>
            </ServerForm>
          </Collapsible>
        ) : null}

        {editing ? (
          <Card>
            <CardHeader icon={<Pencil />} title={`Editar: ${editing.name}`} />
            <ServerForm
              action={updateComplianceRuleAction.bind(null, tenantSlug)}
              className="mt-4 grid gap-3 sm:grid-cols-2"
              key={editing.id}
              resetOnSuccess={false}
              testId="rule-edit"
            >
              <input name="ruleId" type="hidden" value={editing.id} />
              <RuleFields documentTypes={documentTypes} rule={editing} />
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <SubmitButton>Guardar cambios</SubmitButton>
                <Link className="text-sm font-semibold text-primary hover:underline" href={`/t/${tenantSlug}/compliance/rules`}>
                  Cerrar
                </Link>
              </div>
            </ServerForm>
          </Card>
        ) : null}

        <Card>
          <CardHeader description="Lo que falta se ve en Cumplimiento y avisa al asignar." icon={<ListChecks />} title="Reglas" />
          <div className="mt-4 overflow-x-auto">
            {rules.length ? (
              <DataTable caption="Reglas de documentos">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Regla</TableHeaderCell>
                    <TableHeaderCell>Aplica a</TableHeaderCell>
                    <TableHeaderCell>Documento exigido</TableHeaderCell>
                    <TableHeaderCell>Severidad</TableHeaderCell>
                    <TableHeaderCell>Bloquea</TableHeaderCell>
                    <TableHeaderCell>Fechas</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                    {canManage ? <TableHeaderCell>Acciones</TableHeaderCell> : null}
                  </tr>
                </TableHead>
                <TableBody>
                  {rules.map((rule) => (
                    <TableRow data-testid="compliance-rule" key={rule.id}>
                      <TableCell>
                        <span className="font-medium text-foreground">{rule.name}</span>
                        {rule.authority ? <span className="block text-xs text-muted-foreground">{rule.authority}</span> : null}
                        {rule.sourceUrl ? (
                          <a className="block text-xs font-semibold text-primary hover:underline" href={rule.sourceUrl} rel="noopener noreferrer" target="_blank">
                            Fuente
                          </a>
                        ) : null}
                        {rule.notes ? <span className="line-clamp-2 block text-xs text-muted-foreground">{rule.notes}</span> : null}
                      </TableCell>
                      <TableCell>{complianceEntityLabel[rule.entityType as ComplianceEntityType] ?? "—"}</TableCell>
                      <TableCell>{rule.documentType ?? "—"}</TableCell>
                      <TableCell>
                        <StatusBadge label={complianceSeverityLabel[rule.severity]} tone={complianceSeverityTone[rule.severity]} />
                      </TableCell>
                      <TableCell>{rule.blocks ? "Sí" : "No"}</TableCell>
                      <TableCell>
                        <span className="block text-xs">{rule.effectiveFrom ? `Desde ${formatEventDay(rule.effectiveFrom)}` : "Sin fecha de inicio"}</span>
                        <span className="block text-xs text-muted-foreground">
                          {rule.verifiedAt ? `Verificada ${formatEventDay(rule.verifiedAt)}` : "Sin verificar la fuente"}
                        </span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          label={!rule.active ? "Inactiva" : ruleApplies(rule, now) ? "Activa" : "Aún no vigente"}
                          tone={rule.active && ruleApplies(rule, now) ? "success" : "neutral"}
                        />
                      </TableCell>
                      {canManage ? (
                        <TableCell>
                          <Link
                            aria-label={`Editar ${rule.name}`}
                            className="text-xs font-semibold text-primary hover:underline"
                            href={`/t/${tenantSlug}/compliance/rules?editar=${rule.id}`}
                          >
                            Editar
                          </Link>
                          <ServerForm action={setComplianceRuleActiveAction.bind(null, tenantSlug)} className="mt-1" resetOnSuccess={false}>
                            <input name="ruleId" type="hidden" value={rule.id} />
                            <input name="active" type="hidden" value={rule.active ? "false" : "true"} />
                            {rule.active ? (
                              <ConfirmSubmit
                                confirmLabel="Sí, desactivar"
                                label="Desactivar"
                                message="¿Desactivar esta regla? Deja de avisar y de bloquear."
                                size="sm"
                              />
                            ) : (
                              <button className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium hover:bg-muted" type="submit">
                                Reactivar
                              </button>
                            )}
                          </ServerForm>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState description="Todavía no hay reglas. No se exige ningún documento por regla." icon={<ListChecks />} title="Sin reglas" />
            )}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
