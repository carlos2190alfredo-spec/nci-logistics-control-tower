import { ShieldCheck, TriangleAlert, FileWarning, ListChecks, Pencil, Plus } from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { ComplianceEntityFields } from "@/components/tenant/compliance-entity-fields";
import { ExceptionTargetFields } from "@/components/tenant/exception-target-fields";
import { CompliancePhotoForm } from "@/components/tenant/compliance-photo-form";
import {
  Card,
  CardHeader,
  Collapsible,
  DataTable,
  EmptyState,
  Field,
  PageHeader,
  Pagination,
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
  ConfirmSubmit,
  ActionForm,
} from "@/components/ui";
import { requireTenantPermission } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { hasPlanFeature } from "@/lib/server/plan-features";
import { getPlanUsage } from "@/lib/server/plan-limits";
import { complianceKey, getCompliancePage } from "@/lib/server/compliance-data";
import { canBlockDispatch, DEFAULT_ALERT_DAYS } from "@/lib/compliance/expiry";
import { pageBounds, parsePagination } from "@/lib/pagination/parse";
import { SearchForm } from "@/components/tenant/search-form";
import { getMissingDocuments } from "@/lib/server/compliance-rules-data";
import { lightWithMissing, missingReasonLabel } from "@/lib/compliance/rules";
import {
  createComplianceDocumentAction,
  updateComplianceDocumentAction,
  verifyComplianceDocumentAction,
} from "@/lib/server/compliance-actions";
import {
  approveComplianceExceptionAction,
  revokeComplianceExceptionAction,
} from "@/lib/server/exception-actions";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";
import { tenantRoleLabel } from "@/lib/ui/status";
import {
  complianceEntityLabel,
  complianceLightLabel,
  complianceLightTone,
  complianceSeverityLabel,
  complianceSeverityTone,
  complianceStatusLabel,
  complianceStatusTone,
} from "@/lib/ui/compliance";
import { formatDateShort, formatEventDay } from "@/lib/utils";
import { eventDay } from "@/lib/datetime";
import { isUuid } from "@/lib/ids";
import Link from "next/link";
import type { ComplianceDocument } from "@/generated/prisma";

export const metadata = { title: "Cumplimiento" };

export const dynamic = "force-dynamic";

const ENTITY_OPTIONS = Object.entries(complianceEntityLabel);
const SEVERITY_OPTIONS = Object.entries(complianceSeverityLabel);

/** Datos de un documento, iguales al registrarlo y al editarlo. */
function DocumentFields({ doc }: { doc?: ComplianceDocument }) {
  return (
    <>
      <ComplianceEntityFields
        defaultBlocks={doc?.blocksDispatch}
        defaultEntity={doc?.entityId}
        defaultType={doc?.entityType}
        options={ENTITY_OPTIONS}
      />
      <Field defaultValue={doc?.documentType} label="Tipo de documento" name="documentType" placeholder="Licencia, PPC, Seguro…" required />
      <Field defaultValue={doc?.name} label="Nombre" name="name" placeholder="Licencia categoría C" required />
      <Field defaultValue={doc?.number ?? ""} label="Número" name="number" placeholder="LC-123456" required={false} />
      <Field defaultValue={doc?.issuingAuthority ?? ""} label="Autoridad emisora" name="issuingAuthority" placeholder="ATTT" required={false} />
      <Field defaultValue={doc?.holder ?? ""} label="Titular" name="holder" placeholder="Pedro Martínez" required={false} />
      <Field defaultValue={doc?.issuedAt ? eventDay(doc.issuedAt) : ""} label="Fecha de emisión" name="issuedAt" required={false} type="date" />
      <Field defaultValue={doc?.expiresAt ? eventDay(doc.expiresAt) : ""} label="Fecha de vencimiento" name="expiresAt" required={false} type="date" />
      <SelectField defaultValue={doc?.criticality} label="Criticidad" name="criticality">
        {SEVERITY_OPTIONS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <Field
        defaultValue={(doc?.alertDaysBefore ?? DEFAULT_ALERT_DAYS).join(", ")}
        help="Días antes del vencimiento, separados por comas. El mayor marca desde cuándo sale como «Próximo a vencer»."
        label="Avisar antes de vencer (días)"
        name="alertDaysBefore"
        required={false}
      />
      <div className="sm:col-span-2">
        <TextArea defaultValue={doc?.notes ?? ""} label="Observaciones" name="notes" />
      </div>
    </>
  );
}

/** Lo que se puede exceptuar (activos y viajes en curso) y cómo se lee cada objetivo ya aprobado. */
async function getExceptionTargets(tenantId: string, canApprove: boolean, exceptions: { scope: string; targetKey: string }[]) {
  const db = getDb();
  const tripSelect = { id: true, reference: true, origin: true, destination: true, scheduledAt: true } as const;
  const approvedTripIds = exceptions.filter((ex) => ex.scope === "TRIP" && isUuid(ex.targetKey)).map((ex) => ex.targetKey);
  const [vehicles, equipment, drivers, openTrips, approvedTrips] = await Promise.all([
    canApprove
      ? db.vehicle.findMany({ where: { tenantId, status: { not: "INACTIVE" } }, select: { code: true, plate: true }, orderBy: { code: "asc" } })
      : [],
    canApprove
      ? db.equipment.findMany({ where: { tenantId, status: { not: "INACTIVE" } }, select: { code: true, type: true }, orderBy: { code: "asc" } })
      : [],
    canApprove
      ? db.driver.findMany({ where: { tenantId, status: { not: "INACTIVE" } }, select: { code: true, name: true }, orderBy: { name: "asc" } })
      : [],
    canApprove
      ? db.trip.findMany({
          where: { tenantId, status: { notIn: [...TERMINAL_TRIP_STATUSES] } },
          select: tripSelect,
          orderBy: { scheduledAt: "desc" },
          take: 200,
        })
      : [],
    approvedTripIds.length ? db.trip.findMany({ where: { tenantId, id: { in: approvedTripIds } }, select: tripSelect }) : [],
  ]);
  const tripLabel = (trip: (typeof openTrips)[number]) =>
    `${trip.reference} · ${trip.origin} → ${trip.destination} · ${formatDateShort(trip.scheduledAt)}`;
  const assets = [
    ...vehicles.map((v) => ({ value: `VEHICULO:${v.code}`, label: `Vehículo ${v.code} · ${v.plate}` })),
    ...equipment.map((e) => ({ value: `EQUIPO:${e.code}`, label: `Equipo ${e.code} · ${e.type}` })),
    ...drivers.map((d) => ({ value: `CONDUCTOR:${d.code}`, label: `Conductor ${d.code} · ${d.name}` })),
  ];
  return {
    assets,
    trips: openTrips.map((trip) => ({ value: trip.id, label: tripLabel(trip) })),
    labels: new Map([
      ...assets.map((asset) => [asset.value, asset.label] as const),
      ...approvedTrips.map((trip) => [trip.id, trip.reference] as const),
    ]),
  };
}

export default async function CompliancePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.view");
  await requireModuleEnabled(tenant.id, "compliance");
  const pdfIncluded = await hasPlanFeature(tenant.id, "reports");
  // El tope de documentos del plan solo frena las fotos que sube la oficina (ADR-086); aquí no se bloquea nada.
  const planUsage = await getPlanUsage(getDb(), tenant.id);

  const canManage = hasPermission(membership.role, "tenant.compliance.manage");
  const canApproveExceptions = hasPermission(membership.role, "tenant.exceptions.approve");
  // Todas las vigentes, sin tope: la que no sale en pantalla no se puede revocar (DB-15).
  const exceptions = await getDb().complianceException.findMany({
    where: { tenantId: tenant.id, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    orderBy: [{ approvedAt: "desc" }],
  });
  const targets = await getExceptionTargets(tenant.id, canApproveExceptions, exceptions);
  const query = await searchParams;
  const { page: requestedPage, search } = parsePagination(query);
  const overview = await getCompliancePage(tenant.id, requestedPage, new Date(), search);
  const searchQuery = search ? `q=${encodeURIComponent(search)}&` : "";
  // El documento que se edita se busca siempre dentro de la empresa.
  const editing =
    canManage && typeof query.editar === "string" && isUuid(query.editar)
      ? await getDb().complianceDocument.findFirst({ where: { id: query.editar, tenantId: tenant.id } })
      : null;
  const canVerify = hasPermission(membership.role, "tenant.compliance.verify");
  // Lo que piden las reglas de la empresa y no está vigente (ADR-086). Las que bloquean van primero.
  const missing = await getMissingDocuments(tenant.id);
  const light = lightWithMissing(overview.light, missing);
  const missingPage = pageBounds(missing.length, typeof query.faltantes === "string" ? Number.parseInt(query.faltantes, 10) || 1 : 1);
  const decisionsFor = (doc: (typeof overview.rows)[number]) => {
    if (doc.status === "REEMPLAZADO" || doc.status === "NO_APLICABLE") return [];
    const out: { value: string; label: string }[] = [];
    const expired = doc.daysUntilExpiry !== null && doc.daysUntilExpiry < 0;
    if (doc.status !== "VIGENTE" && !expired) out.push({ value: "VIGENTE", label: "Verificar" });
    if (doc.status === "PENDIENTE" || doc.status === "EN_REVISION") out.push({ value: "RECHAZADO", label: "Rechazar" });
    if (doc.status === "VIGENTE") out.push({ value: "SUSPENDIDO", label: "Suspender" });
    if (overview.replaced.has(complianceKey(doc)) && (doc.status !== "VIGENTE" || expired)) {
      out.push({ value: "REEMPLAZADO", label: "Reemplazado" });
    }
    return out;
  };

  return (
    <AppShell
      brandContext="Centro de control"
      brandName={tenant.name}
      navGroups={getTenantNavGroups(tenantSlug, membership.role)}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          actions={
            <>
            <Link
              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
              href={`/t/${tenantSlug}/compliance/rules`}
            >
              <ListChecks aria-hidden className="size-4" />
              Reglas de documentos
            </Link>
            {pdfIncluded ? (
              <a
                className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
                download
                href={`/api/t/${tenantSlug}/compliance/report.pdf`}
              >
                <FileWarning aria-hidden className="size-4" />
                Reporte PDF
              </a>
            ) : (
              <span className="text-sm text-muted-foreground">Reporte PDF: no incluido en su plan</span>
            )}
            </>
          }
          breadcrumbs={[
            { label: tenant.name, href: `/t/${tenantSlug}` },
            { label: "Cumplimiento" },
          ]}
          description="Registro documental, vencimientos y habilitación operativa."
          meta={
            <StatusBadge
              label={`Semáforo: ${complianceLightLabel[light]}`}
              tone={complianceLightTone[light]}
            />
          }
          title="Cumplimiento y documentos"
        />

        {planUsage.usage.documents >= planUsage.plan.maxDocuments ? (
          <p className="text-sm text-warning-strong" data-testid="document-limit-warning">
            Alcanzó el número de documentos de su plan ({planUsage.plan.maxDocuments}). Ya no se pueden adjuntar fotos de
            oficina a los viajes. Los documentos de cumplimiento, las fotos del conductor y los comprobantes de entrega se
            siguen guardando. Para ampliar el plan, escriba a NCI Automation.
          </p>
        ) : null}

        {/* Aviso obligatorio de validación humana */}
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
          <p className="font-semibold">Aviso de cumplimiento</p>
          <p className="mt-0.5 text-warning-foreground/90">
            Esta herramienta es un sistema configurable de registro, verificación y alertas.
            No sustituye a las autoridades competentes (ATTT, Aduanas, Bomberos, AMP, PORTCEL,
            terminales, navieras) ni constituye asesoría legal. Valide periódicamente los
            requisitos con las autoridades y asesores correspondientes.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <Card>
            <CardHeader icon={<FileWarning />} title="Vencidos" />
            <p className="mt-2 text-3xl font-bold text-foreground">{overview.counts.VENCIDO}</p>
          </Card>
          <Card>
            <CardHeader icon={<TriangleAlert />} title="Próximos a vencer" />
            <p className="mt-2 text-3xl font-bold text-foreground">{overview.counts.PROXIMO_A_VENCER}</p>
          </Card>
          <Card>
            <CardHeader icon={<ShieldCheck />} title="Vigentes" />
            <p className="mt-2 text-3xl font-bold text-foreground">{overview.counts.VIGENTE}</p>
          </Card>
          <Card>
            <CardHeader icon={<TriangleAlert />} title="Bloquean despacho" />
            <p className="mt-2 text-3xl font-bold text-foreground">{overview.blockingCount}</p>
          </Card>
          <Card>
            <CardHeader icon={<FileWarning />} title="Sin verificar" />
            <p className="mt-2 text-3xl font-bold text-foreground">{overview.unverified}</p>
            <p className="mt-1 text-xs text-muted-foreground">Avisan al asignar; bloquean cuando vencen.</p>
          </Card>
        </div>

        {canManage ? (
          <Collapsible icon={<Plus />} summary="Registrar documento" tone="default">
            <ServerForm
              action={createComplianceDocumentAction.bind(null, tenantSlug)}
              className="grid gap-3 sm:grid-cols-2"
            >
              <DocumentFields />
              <div className="sm:col-span-2">
                <SubmitButton>Registrar documento</SubmitButton>
              </div>
            </ServerForm>
          </Collapsible>
        ) : null}

        {editing && editing.status !== "REEMPLAZADO" ? (
          <Card>
            <CardHeader
              description="Un documento verificado vuelve a Pendiente al guardar cambios, salvo que solo cambie los días de aviso."
              icon={<Pencil />}
              title={`Editar: ${editing.name}`}
            />
            <ServerForm
              action={updateComplianceDocumentAction.bind(null, tenantSlug)}
              className="mt-4 grid gap-3 sm:grid-cols-2"
              key={editing.id}
              resetOnSuccess={false}
              testId="compliance-edit"
            >
              <input name="documentId" type="hidden" value={editing.id} />
              <DocumentFields doc={editing} />
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <SubmitButton>Guardar cambios</SubmitButton>
                <Link className="text-sm font-semibold text-primary hover:underline" href={`/t/${tenantSlug}/compliance?page=${overview.page}`}>
                  Cerrar
                </Link>
              </div>
            </ServerForm>
            <div className="mt-4 border-t border-border pt-4" data-testid="compliance-photo">
              {editing.fileAttachmentId ? (
                <a className="mb-3 inline-block text-sm font-semibold text-primary hover:underline" href={`/api/t/${tenantSlug}/compliance/${editing.id}/photo`} rel="noreferrer" target="_blank">
                  Ver la foto actual
                </a>
              ) : null}
              <CompliancePhotoForm documentId={editing.id} hasPhoto={Boolean(editing.fileAttachmentId)} key={editing.id} tenantSlug={tenantSlug} />
            </div>
          </Card>
        ) : null}

        {missing.length ? (
          <Card>
            <CardHeader
              description={`${missing.length} según las reglas de su empresa. Se quitan al registrar y verificar el documento.`}
              icon={<TriangleAlert />}
              title="Documentos que faltan"
            />
            <div className="mt-4 overflow-x-auto">
              <DataTable caption="Documentos exigidos que faltan">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Entidad</TableHeaderCell>
                    <TableHeaderCell>Documento exigido</TableHeaderCell>
                    <TableHeaderCell>Situación</TableHeaderCell>
                    <TableHeaderCell>Severidad</TableHeaderCell>
                    <TableHeaderCell>Bloquea</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {missing.slice(missingPage.skip, missingPage.skip + missingPage.take).map(({ rule, unit, reason }) => (
                    <TableRow data-testid="compliance-missing" key={`${rule.id}:${unit.code}`}>
                      <TableCell>
                        <span className="font-medium text-foreground">{complianceEntityLabel[unit.entityType]}</span>
                        <span className="block text-xs text-muted-foreground">{unit.code}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-medium text-foreground">{rule.documentType}</span>
                        <span className="block text-xs text-muted-foreground">{`Regla: ${rule.name}`}</span>
                      </TableCell>
                      <TableCell>{missingReasonLabel[reason]}</TableCell>
                      <TableCell>
                        <StatusBadge label={complianceSeverityLabel[rule.severity]} tone={complianceSeverityTone[rule.severity]} />
                      </TableCell>
                      <TableCell>{rule.blocks ? "Sí" : "No"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            </div>
            <div className="mt-4">
              <Pagination
                buildUrl={(target) => `/t/${tenantSlug}/compliance?page=${overview.page}&faltantes=${target}`}
                hasNext={missingPage.page < missingPage.pageCount}
                hasPrev={missingPage.page > 1}
                page={missingPage.page}
                pageSize={missingPage.pageSize}
                total={missing.length}
                totalPages={missingPage.pageCount}
              />
            </div>
          </Card>
        ) : null}

        <Card>
          <CardHeader description="Documentos registrados y su estado efectivo." icon={<ShieldCheck />} title="Documentos" />
          <div className="mt-4">
            <SearchForm
              action={`/t/${tenantSlug}/compliance`}
              label="Buscar documentos de cumplimiento"
              placeholder="Entidad, documento, número o titular"
              query={search}
            />
          </div>
          <div className="mt-4 overflow-x-auto">
            {overview.rows.length ? (
              <DataTable caption="Documentos de cumplimiento">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Entidad</TableHeaderCell>
                    <TableHeaderCell>Documento</TableHeaderCell>
                    <TableHeaderCell>Estado</TableHeaderCell>
                    <TableHeaderCell>Vence</TableHeaderCell>
                    <TableHeaderCell>Criticidad</TableHeaderCell>
                    <TableHeaderCell>Despacho</TableHeaderCell>
                    {canVerify ? <TableHeaderCell>Acciones</TableHeaderCell> : null}
                  </tr>
                </TableHead>
                <TableBody>
                  {overview.rows.map((doc) => (
                    <TableRow key={doc.id}>
                      <TableCell>
                        <span className="font-medium text-foreground">{complianceEntityLabel[doc.entityType]}</span>
                        <span className="block text-xs text-muted-foreground">{doc.entityId}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-medium text-foreground">{doc.name}</span>
                        <span className="block text-xs text-muted-foreground">{doc.documentType}</span>
                        {canManage && doc.status !== "REEMPLAZADO" ? (
                          <Link
                            aria-label={`Editar ${doc.name}`}
                            className="text-xs font-semibold text-primary hover:underline"
                            href={`/t/${tenantSlug}/compliance?${searchQuery}page=${overview.page}&editar=${doc.id}`}
                          >
                            Editar
                          </Link>
                        ) : null}
                        {doc.fileAttachmentId ? (
                          <a
                            aria-label={`Ver foto de ${doc.name}`}
                            className="ml-2 text-xs font-semibold text-primary hover:underline"
                            href={`/api/t/${tenantSlug}/compliance/${doc.id}/photo`}
                            rel="noreferrer"
                            target="_blank"
                          >
                            Ver foto
                          </a>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          label={complianceStatusLabel[doc.effectiveStatus]}
                          tone={complianceStatusTone[doc.effectiveStatus]}
                        />
                      </TableCell>
                      <TableCell>
                        {doc.expiresAt ? (
                          <>
                            <span className="tabular-nums">{formatEventDay(doc.expiresAt)}</span>
                            {doc.daysUntilExpiry !== null ? (
                              <span className="block text-xs text-muted-foreground">
                                {doc.daysUntilExpiry === 0
                                  ? "vence hoy"
                                  : doc.daysUntilExpiry < 0
                                    ? `hace ${Math.abs(doc.daysUntilExpiry)} d`
                                    : `en ${doc.daysUntilExpiry} d`}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          label={complianceSeverityLabel[doc.criticality]}
                          tone={complianceSeverityTone[doc.criticality]}
                        />
                      </TableCell>
                      <TableCell>{doc.blocksDispatch && canBlockDispatch(doc.entityType) ? "Sí" : "No"}</TableCell>
                      {canVerify ? (
                        <TableCell>
                          {decisionsFor(doc).length ? (
                            <ServerForm
                              action={verifyComplianceDocumentAction.bind(null, tenantSlug)}
                              className="flex flex-wrap gap-1.5"
                              resetOnSuccess={false}
                            >
                              <input name="documentId" type="hidden" value={doc.id} />
                              {decisionsFor(doc).map((decision) => (
                                <button
                                  className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                                  key={decision.value}
                                  name="decision"
                                  type="submit"
                                  value={decision.value}
                                >
                                  {decision.label}
                                </button>
                              ))}
                            </ServerForm>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState
                description={search ? "Revise lo escrito o quite la búsqueda." : "Registre licencias, permisos, seguros e inspecciones para controlar sus vencimientos."}
                icon={<ShieldCheck />}
                title={search ? "Sin resultados" : "Sin documentos de cumplimiento"}
              />
            )}
          </div>
          <div className="mt-4">
            <Pagination
              buildUrl={(target) => `/t/${tenantSlug}/compliance?${searchQuery}page=${target}`}
              hasNext={overview.page < overview.pageCount}
              hasPrev={overview.page > 1}
              page={overview.page}
              pageSize={overview.pageSize}
              total={overview.total}
              totalPages={overview.pageCount}
            />
          </div>
        </Card>

        <Card>
          <CardHeader
            description="Excepciones aprobadas que permiten un despacho pese a un bloqueo. Requieren justificación y alcance; sin fecha de vencimiento valen hasta que se revoquen."
            icon={<ShieldCheck />}
            title="Excepciones vigentes"
          />
          <div className="mt-4 overflow-x-auto">
            {exceptions.length ? (
              <DataTable caption="Excepciones aprobadas">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Bloqueo</TableHeaderCell>
                    <TableHeaderCell>Alcance</TableHeaderCell>
                    <TableHeaderCell>Objetivo</TableHeaderCell>
                    <TableHeaderCell>Vence</TableHeaderCell>
                    <TableHeaderCell>Justificación</TableHeaderCell>
                    {canApproveExceptions ? (
                      <TableHeaderCell>
                        <span className="sr-only">Acciones</span>
                      </TableHeaderCell>
                    ) : null}
                  </tr>
                </TableHead>
                <TableBody>
                  {exceptions.map((ex) => (
                    <TableRow key={ex.id}>
                      <TableCell>{{ COMPLIANCE: "Cumplimiento", MAINTENANCE: "Mantenimiento" }[ex.gate]}</TableCell>
                      <TableCell>{ex.scope === "TRIP" ? "Viaje" : "Activo"}</TableCell>
                      <TableCell className="font-mono text-xs">{targets.labels.get(ex.targetKey) ?? ex.targetKey}</TableCell>
                      <TableCell numeric>{ex.expiresAt ? formatDateShort(ex.expiresAt) : "—"}</TableCell>
                      <TableCell>
                        <span className="line-clamp-2 text-sm">{ex.justification}</span>
                      </TableCell>
                      {canApproveExceptions ? (
                        <TableCell>
                          <ActionForm action={revokeComplianceExceptionAction.bind(null, tenantSlug)}>
                            <input name="exceptionId" type="hidden" value={ex.id} />
                            <ConfirmSubmit
                              confirmLabel="Sí, revocar"
                              label="Revocar"
                              message="¿Revocar esta excepción? El bloqueo vuelve a aplicarse de inmediato."
                              size="sm"
                            />
                          </ActionForm>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState
                compact
                description="No hay excepciones aprobadas en este momento."
                icon={<ShieldCheck />}
                title="Sin excepciones vigentes"
              />
            )}
          </div>

          {canApproveExceptions ? (
            <details className="mt-4 rounded-lg border border-border p-3">
              <summary className="cursor-pointer py-2.5 text-sm font-semibold text-foreground">
                Aprobar excepción
              </summary>
              <ServerForm
                action={approveComplianceExceptionAction.bind(null, tenantSlug)}
                className="mt-3 grid gap-3 sm:grid-cols-2"
              >
                <SelectField label="Bloqueo" name="gate">
                  <option value="COMPLIANCE">Cumplimiento</option>
                  <option value="MAINTENANCE">Mantenimiento</option>
                </SelectField>
                <ExceptionTargetFields assets={targets.assets} trips={targets.trips} />
                <Field label="Vence" name="expiresAt" required={false} type="datetime-local" />
                <div className="sm:col-span-2">
                  <TextArea label="Justificación" name="justification" required />
                </div>
                <Field label="Referencia de evidencia" name="evidenceRef" required={false} />
                <div className="sm:col-span-2">
                  <SubmitButton>Aprobar excepción</SubmitButton>
                </div>
              </ServerForm>
            </details>
          ) : null}
        </Card>
      </div>
    </AppShell>
  );
}
