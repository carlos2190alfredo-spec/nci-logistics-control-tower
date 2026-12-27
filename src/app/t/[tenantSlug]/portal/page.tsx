import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Container,
  FileText,
  Home,
  Inbox,
  MapPin,
  PackageOpen,
  Phone,
  PlusCircle,
  Route,
  Search,
  TriangleAlert,
} from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { isUnconfiguredSupportMail } from "@/lib/server/support-mail-rules";
import { ManifestProgress } from "@/components/brand/manifest-progress";
import { AppShell } from "@/components/shell/app-shell";
import type { ShellNavGroup } from "@/components/shell/shell-chrome";
import { TripMap } from "@/components/trip-map";
import {
  ActionForm,
  Card,
  CardHeader,
  Collapsible,
  ConfirmSubmit,
  DocumentCard,
  EmptyState,
  Field,
  MetricCard,
  PageHeader,
  Pagination,
  SelectField,
  StatusBadge,
  SubmitButton,
  TenantBrandingProvider,
  TextArea,
  Timeline,
  TimelineItem,
  ServerForm,
} from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { isLocalEnv } from "@/lib/app-env";
import { createServiceRequestAction } from "@/lib/server/actions";
import { customerRequestAction } from "@/lib/server/request-actions";
import { availableRequestActions } from "@/lib/domain/request-state-machine";
import type { ServiceRequest } from "@/generated/prisma";
import { customerNextStep, ETA_EDITABLE_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { parsePagination } from "@/lib/pagination/parse";
import { requireCustomerMembership } from "@/lib/server/auth";
import { hasPlanFeature } from "@/lib/server/plan-features";
import { PlanNotIncludedNotice } from "@/components/tenant/plan-not-included";
import { getDb } from "@/lib/server/db";
import { normalizeSearchQuery, SEARCH_MAX_LENGTH, SEARCH_MIN_LENGTH } from "@/lib/server/global-search";
import { portalListFilters, portalNoticeFilter } from "@/lib/server/portal-search";
import {
  customerRoleLabel,
  incidentStatusLabel,
  incidentStatusTone,
  requestStatusLabel,
  requestStatusTone,
  tripStatusTone,
} from "@/lib/ui/status";
import { MANIFEST_STAGES, manifestStageIndex } from "@/lib/ui/manifest";
import { formatDate, formatDateShort } from "@/lib/utils";

export const metadata = { title: "Portal del cliente" };

function documentLabel(filename: string) {
  if (filename.endsWith("-pod.pdf")) {
    return `Prueba de entrega ${filename.replace(/-pod\.pdf$/, "")}`;
  }
  if (filename.startsWith("evidence-")) {
    return "Evidencia de entrega";
  }
  return filename;
}

/** Tamaño de página de cada lista del portal. Todas se recorren enteras (ADR-065). */
const PORTAL_PAGE_SIZE = { solicitudes: 10, servicios: 10, incidencias: 8, documentos: 9, avisos: 5 } as const;
type PortalList = keyof typeof PORTAL_PAGE_SIZE;
const NO_MATCH_HINT = "Pruebe con otra referencia o quite la búsqueda.";

/** Acciones del cliente sobre su solicitud segun el estado (ADR-035). */
function CustomerRequestActions({
  request,
  tenantSlug,
  canAct,
}: {
  request: ServiceRequest;
  tenantSlug: string;
  canAct: boolean;
}) {
  // Solo CUSTOMER_ADMIN modifica solicitudes; el servidor lo vuelve a exigir.
  const actions = canAct
    ? availableRequestActions(request.status, "CUSTOMER")
    : [];
  const showReason =
    (request.status === "REJECTED" ||
      request.status === "INFORMATION_REQUIRED") &&
    request.statusReason;
  if (!actions.length && !showReason) return null;
  return (
    <div className="grid w-full gap-2">
      {showReason ? (
        <p
          className={
            request.status === "REJECTED"
              ? "text-sm text-danger-strong"
              : "text-sm text-warning-strong"
          }
        >
          {request.status === "REJECTED"
            ? "Motivo del rechazo: "
            : "Operaciones necesita: "}
          {request.statusReason}
        </p>
      ) : null}
      {actions.includes("provide_info") ? (
        <ActionForm
          action={customerRequestAction.bind(null, tenantSlug)}
          className="grid gap-2"
        >
          <input name="requestId" type="hidden" value={request.id} />
          <input name="decision" type="hidden" value="provide_info" />
          <TextArea label="Su respuesta" name="reason" required rows={2} />
          <SubmitButton variant="secondary">Enviar respuesta</SubmitButton>
        </ActionForm>
      ) : null}
      {actions.includes("submit_draft") ? (
        <ActionForm
          action={customerRequestAction.bind(null, tenantSlug)}
          className="grid gap-2"
        >
          <input name="requestId" type="hidden" value={request.id} />
          <input name="decision" type="hidden" value="submit_draft" />
          <SubmitButton variant="secondary">
            Enviar borrador a operaciones
          </SubmitButton>
        </ActionForm>
      ) : null}
      {actions.includes("cancel") ? (
        <Collapsible summary="Cancelar solicitud">
          <ActionForm
            action={customerRequestAction.bind(null, tenantSlug)}
            className="grid gap-2"
          >
            <input name="requestId" type="hidden" value={request.id} />
            <input name="decision" type="hidden" value="cancel" />
            <TextArea label="Motivo (opcional)" name="reason" rows={2} />
            <ConfirmSubmit
              cancelLabel="Volver"
              confirmLabel="Sí, cancelar la solicitud"
              label="Cancelar solicitud"
              message={`¿Cancelar la solicitud ${request.reference}? No se puede deshacer; para pedir el servicio tendrá que crear otra.`}
              triggerVariant="danger"
            />
          </ActionForm>
        </Collapsible>
      ) : null}
    </div>
  );
}

export default async function CustomerPortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await params;
  const sp = await searchParams;
  const { tenant, customerAccount, membership } =
    await requireCustomerMembership(tenantSlug);
  const db = getDb();
  const own = { tenantId: tenant.id, customerAccountId: customerAccount.id };
  if (!(await hasPlanFeature(tenant.id, "portal"))) {
    // Sin portal en el plan (AUTZ-06): se dice aquí mismo. Los documentos ya emitidos se pueden seguir descargando,
    // porque el comprobante de entrega nunca se bloquea.
    const delivered = await db.document.findMany({
      where: portalListFilters(own, null).documents,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    return (
      <TenantBrandingProvider branding={tenant.branding}>
        <AppShell
          brandContext="Portal de servicios"
          brandName={tenant.branding?.wordmark ?? tenant.name}
          navGroups={[]}
          screenSearch={false}
          user={{ name: customerAccount.name, role: customerRoleLabel[membership.role] }}
        >
          <div className="anim-page grid gap-6">
            <PlanNotIncludedNotice title="Portal del cliente" />
            {delivered.length ? (
              <Card>
                <CardHeader icon={<FileText />} title="Sus documentos" />
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {delivered.map((document) => (
                    <DocumentCard
                      createdAt={document.createdAt}
                      filename={document.filename}
                      href={`/api/t/${tenantSlug}/documents/${document.id}`}
                      key={document.id}
                      label={documentLabel(document.filename)}
                      mimeType={document.mimeType}
                    />
                  ))}
                </div>
              </Card>
            ) : null}
          </div>
        </AppShell>
      </TenantBrandingProvider>
    );
  }
  // Búsqueda (ADR-080): filtra las cuatro listas; las cifras de arriba y «Avance autorizado» siguen completas.
  const rawQuery = typeof sp.q === "string" ? sp.q.trim() : "";
  const query = normalizeSearchQuery(rawQuery);
  const everything = portalListFilters(own, null);
  const matching = portalListFilters(own, query);
  // Los avisos no entran en la búsqueda.
  const notices = portalNoticeFilter(own, customerAccount.name);
  const tripInclude = {
    events: {
      where: { visibleToCustomer: true },
      orderBy: { createdAt: "desc" as const },
      take: 8,
    },
    proof: true,
  };
  const [serviceTypes, requestCount, tripCount, incidentMatches, documentMatches, incidentCount, documentCount, activeCount, completedCount, noticeCount] =
    await Promise.all([
      db.serviceType.findMany({ where: { tenantId: tenant.id, active: true }, orderBy: { name: "asc" } }),
      db.serviceRequest.count({ where: matching.requests }),
      db.trip.count({ where: matching.trips }),
      db.incident.count({ where: matching.incidents }),
      db.document.count({ where: matching.documents }),
      db.incident.count({ where: everything.incidents }),
      db.document.count({ where: everything.documents }),
      db.trip.count({ where: { ...own, status: { notIn: ["CLOSED", "CANCELLED"] } } }),
      db.trip.count({ where: { ...own, status: "CLOSED" } }),
      db.notificationDelivery.count({ where: notices }),
    ]);

  const totals: Record<PortalList, number> = {
    solicitudes: requestCount,
    servicios: tripCount,
    incidencias: incidentMatches,
    documentos: documentMatches,
    avisos: noticeCount,
  };
  const pageOf = (list: PortalList) => {
    const pageSize = PORTAL_PAGE_SIZE[list];
    const totalPages = Math.max(1, Math.ceil(totals[list] / pageSize));
    const page = Math.min(parsePagination({ page: sp[list] }).page, totalPages);
    return { page, pageSize, totalPages, total: totals[list], skip: (page - 1) * pageSize, take: pageSize };
  };
  const pages: Record<PortalList, ReturnType<typeof pageOf>> = {
    solicitudes: pageOf("solicitudes"),
    servicios: pageOf("servicios"),
    incidencias: pageOf("incidencias"),
    documentos: pageOf("documentos"),
    avisos: pageOf("avisos"),
  };

  const [requests, trips, incidents, documents, activeTrip, noticeRows] = await Promise.all([
    db.serviceRequest.findMany({
      where: matching.requests,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: pages.solicitudes.skip,
      take: pages.solicitudes.take,
    }),
    db.trip.findMany({
      where: matching.trips,
      include: tripInclude,
      orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
      skip: pages.servicios.skip,
      take: pages.servicios.take,
    }),
    db.incident.findMany({
      where: matching.incidents,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: pages.incidencias.skip,
      take: pages.incidencias.take,
    }),
    db.document.findMany({
      where: matching.documents,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: pages.documentos.skip,
      take: pages.documentos.take,
    }),
    // «Avance autorizado» no depende de la página que se esté mirando.
    db.trip
      .findFirst({ where: { ...own, status: { notIn: ["CLOSED", "CANCELLED"] } }, orderBy: { scheduledAt: "desc" } })
      .then((open) => open ?? db.trip.findFirst({ where: own, orderBy: { scheduledAt: "desc" } })),
    db.notificationDelivery.findMany({
      where: notices,
      select: { id: true, subject: true, body: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: pages.avisos.skip,
      take: pages.avisos.take,
    }),
  ]);
  const basePath = `/t/${tenantSlug}/portal`;
  /** Cambiar de página en una lista conserva la página de las otras. */
  const listPagination = (list: PortalList) => {
    const info = pages[list];
    return (
      <div className="mt-4">
        <Pagination
          buildUrl={(target) => {
            const params = new URLSearchParams(query ? { q: query } : undefined);
            for (const key of Object.keys(PORTAL_PAGE_SIZE) as PortalList[]) {
              const value = key === list ? target : pages[key].page;
              if (value > 1) params.set(key, String(value));
            }
            const search = params.toString();
            return `${basePath}${search ? `?${search}` : ""}#${list}`;
          }}
          hasNext={info.page < info.totalPages}
          hasPrev={info.page > 1}
          page={info.page}
          pageSize={info.pageSize}
          total={info.total}
          totalPages={info.totalPages}
        />
      </div>
    );
  };
  // Los datos de ejemplo del formulario (contenedor, booking, sello...) solo se
  // precargan en local: las pruebas E2E dependen de ellos. En staging y produccion
  // el formulario arranca vacio para no enviar datos ficticios a operaciones reales;
  // los ejemplos van como placeholder.
  const demoValue = (value: string) => (isLocalEnv() ? value : undefined);

  // Cada sección es un ancla de esta página. `tabLabel` la pone en la barra inferior del teléfono (ADR-080), donde
  // caben cuatro: quien puede pedir servicios ve «Solicitar»; quien solo consulta, «Incidencias».
  const canRequest = membership.role === "CUSTOMER_ADMIN";
  const navGroups: ShellNavGroup[] = [
    {
      items: [{ label: "Inicio", href: basePath, icon: <Home />, exact: true, tabLabel: "Inicio" }],
    },
    {
      title: "Servicios",
      items: [
        ...(canRequest
          ? [{ label: "Solicitar servicio", href: `${basePath}#solicitar`, icon: <PlusCircle />, tabLabel: "Solicitar" }]
          : []),
        { label: "Mis servicios", href: `${basePath}#servicios`, icon: <Route />, tabLabel: "Servicios" },
        {
          label: "Incidencias",
          href: `${basePath}#incidencias`,
          icon: <TriangleAlert />,
          tabLabel: canRequest ? undefined : "Incidencias",
        },
        { label: "Documentos", href: `${basePath}#documentos`, icon: <FileText />, tabLabel: "Documentos" },
        { label: "Avisos", href: `${basePath}#avisos`, icon: <Bell /> },
      ],
    },
  ];
  const searchResults = [
    { id: "solicitudes", label: "Solicitudes", total: totals.solicitudes },
    { id: "servicios", label: "Servicios", total: totals.servicios },
    { id: "incidencias", label: "Incidencias", total: totals.incidencias },
    { id: "documentos", label: "Documentos", total: totals.documentos },
  ];
  const foundNothing = Boolean(query) && searchResults.every((result) => result.total === 0);

  return (
    <TenantBrandingProvider branding={tenant.branding}>
      <AppShell
        brandContext="Portal de servicios"
        brandName={tenant.branding?.wordmark ?? tenant.name}
        navGroups={navGroups}
        screenSearch={false}
        user={{
          name: customerAccount.name,
          role: customerRoleLabel[membership.role],
        }}
      >
        <div className="anim-page grid gap-6">
          <PageHeader
            breadcrumbs={[{ label: tenant.name }, { label: "Portal cliente" }]}
            description="Consulte sus servicios, solicite transporte y descargue sus documentos."
            title={`${tenant.name} - Portal Cliente`}
          />

          <search className="grid gap-3">
            <Form action={basePath} className="flex max-w-2xl gap-2">
              <div className="relative min-w-0 flex-1">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  aria-label="Buscar en sus solicitudes, servicios, incidencias y documentos"
                  className="min-h-11 w-full rounded-lg border border-border bg-surface py-2 pl-9 pr-3 text-base text-foreground shadow-xs transition-colors duration-150 placeholder:text-faint-foreground hover:border-border-strong focus:border-primary sm:text-sm"
                  defaultValue={rawQuery}
                  enterKeyHint="search"
                  key={rawQuery}
                  maxLength={SEARCH_MAX_LENGTH}
                  minLength={SEARCH_MIN_LENGTH}
                  name="q"
                  placeholder="Referencia o ciudad"
                  required
                  type="search"
                />
              </div>
              <button className={buttonStyles({ className: "min-h-11 shrink-0", variant: "secondary" })} type="submit">
                Buscar
              </button>
            </Form>
            {query ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" data-testid="portal-search-summary">
                <p className="w-full text-muted-foreground sm:w-auto" role="status">
                  {foundNothing ? "Sin coincidencias para " : "Resultados para "}
                  <span className="break-all font-semibold text-foreground">«{query}»</span>
                </p>
                {searchResults
                  .filter((result) => result.total > 0)
                  .map((result) => (
                    <a
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 font-semibold text-foreground shadow-xs transition-colors hover:bg-muted"
                      href={`#${result.id}`}
                      key={result.id}
                    >
                      {result.label}
                      <span className="tabular-nums text-primary">{result.total}</span>
                    </a>
                  ))}
                <Link className="inline-flex min-h-9 items-center font-semibold text-primary hover:text-primary-hover" href={basePath}>
                  Quitar búsqueda
                </Link>
              </div>
            ) : rawQuery ? (
              <p className="text-sm text-muted-foreground" role="status">
                Escriba entre {SEARCH_MIN_LENGTH} y {SEARCH_MAX_LENGTH} caracteres para buscar.
              </p>
            ) : null}
          </search>

          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <MetricCard
              hint="En ejecución o programados"
              href="#servicios"
              icon={<Route />}
              label="Servicios activos"
              tone="primary"
              value={activeCount}
            />
            <MetricCard
              hint="Entregados y cerrados"
              icon={<CheckCircle2 />}
              label="Servicios completados"
              tone="success"
              value={completedCount}
            />
            <MetricCard
              hint={
                incidentCount > 0
                  ? "Comunicadas por su transportista"
                  : "Sin novedades reportadas"
              }
              href="#incidencias"
              icon={<TriangleAlert />}
              label="Incidencias"
              tone={incidentCount > 0 ? "warning" : "default"}
              value={<span data-testid="portal-count-incidents">{incidentCount}</span>}
            />
            <MetricCard
              hint="PODs y evidencias disponibles"
              href="#documentos"
              icon={<FileText />}
              label="Documentos"
              value={<span data-testid="portal-count-documents">{documentCount}</span>}
            />
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
            {canRequest ? (
            <Card className="scroll-mt-20" id="solicitar">
              <CardHeader
                description="Complete los datos y su transportista confirmará el servicio."
                icon={<PlusCircle />}
                title="Nueva solicitud de transporte"
              />
              <ServerForm
                action={createServiceRequestAction.bind(null, tenantSlug)}
                className="mt-4 grid gap-5"
              >
                <input name="intent" type="hidden" value="REQUESTED" />

                <fieldset className="grid gap-3.5 rounded-lg border border-border p-4">
                  <legend className="flex items-center gap-1.5 px-1 text-sm font-bold text-foreground">
                    <MapPin aria-hidden className="size-4 text-primary" />
                    Ruta y programación
                  </legend>
                  <SelectField label="Tipo de servicio" name="serviceTypeId">
                    {serviceTypes.map((type) => (
                      <option data-container={type.requiresContainerData || undefined} key={type.id} value={type.id}>
                        {type.name}
                      </option>
                    ))}
                  </SelectField>
                  <Field
                    defaultValue={demoValue(
                      "Manzanillo International Terminal",
                    )}
                    label="Origen"
                    name="origin"
                    placeholder="Terminal, puerto o dirección de recogida"
                  />
                  <Field
                    defaultValue={demoValue("Puerto de Balboa")}
                    label="Destino"
                    name="destination"
                    placeholder="Terminal, puerto o dirección de entrega"
                  />
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <Field
                      label="Fecha requerida"
                      name="requestedDate"
                      type="datetime-local"
                    />
                    <SelectField label="Prioridad" name="priority">
                      <option value="NORMAL">Normal</option>
                      <option value="URGENT">Urgente</option>
                    </SelectField>
                  </div>
                </fieldset>

                {/* Se oculta (globals.css) si el tipo elegido no pide contenedor; el servidor lo decide igual. */}
                <fieldset className="grid gap-3.5 rounded-lg border border-border p-4" data-container-fields>
                  <legend className="flex items-center gap-1.5 px-1 text-sm font-bold text-foreground">
                    <Container aria-hidden className="size-4 text-primary" />
                    Datos del contenedor
                  </legend>
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <Field
                      defaultValue={demoValue("NCIU7654321")}
                      label="Número de contenedor"
                      name="containerNumber"
                      placeholder="Ej.: MSCU1234567"
                    />
                    <Field
                      defaultValue={demoValue("40HC")}
                      label="Tamaño"
                      name="containerSize"
                      placeholder="Ej.: 40HC"
                    />
                    <Field
                      defaultValue={demoValue("Dry")}
                      label="Tipo de contenedor"
                      name="containerType"
                      placeholder="Ej.: Dry"
                    />
                    <Field
                      defaultValue={demoValue("Naviera Demo")}
                      label="Naviera"
                      name="shippingLine"
                      placeholder="Nombre de la naviera"
                    />
                    <Field
                      defaultValue={demoValue("MIT")}
                      label="Terminal"
                      name="terminal"
                      placeholder="Ej.: MIT"
                    />
                    <Field
                      defaultValue={demoValue("SELLO-123")}
                      label="Número de sello"
                      name="sealNumber"
                      placeholder="Número del sello"
                    />
                    <SelectField label="Estado de carga" name="loadStatus">
                      <option value="LOADED">Cargado</option>
                      <option value="EMPTY">Vacío</option>
                    </SelectField>
                    <SelectField
                      label="Retorno de vacío"
                      name="emptyReturnRequired"
                    >
                      <option value="YES">Sí</option>
                      <option value="NO">No</option>
                    </SelectField>
                  </div>
                  <Field
                    defaultValue={demoValue("BOOK-DEMO-001")}
                    help="Referencia de booking de su naviera o interna."
                    label="Booking o referencia"
                    name="bookingReference"
                    placeholder="Ej.: BKG123456"
                  />
                </fieldset>

                <fieldset className="grid gap-3.5 rounded-lg border border-border p-4">
                  <legend className="flex items-center gap-1.5 px-1 text-sm font-bold text-foreground">
                    <Phone aria-hidden className="size-4 text-primary" />
                    Contacto e instrucciones
                  </legend>
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <Field
                      defaultValue={demoValue("Coordinador Demo")}
                      label="Contacto"
                      name="contactName"
                      placeholder="Nombre de quien coordina"
                    />
                    <Field
                      defaultValue={demoValue("+50760000000")}
                      label="Teléfono de contacto"
                      name="contactPhone"
                      placeholder="Ej.: +507 6000 0000"
                    />
                  </div>
                  <TextArea
                    help="Estas instrucciones serán visibles para el equipo operativo."
                    label="Instrucciones visibles"
                    name="customerNotes"
                  />
                </fieldset>

                <SubmitButton size="lg">Crear solicitud</SubmitButton>
              </ServerForm>
            </Card>
            ) : null}

            <div className="grid min-w-0 content-start gap-6">
              <Card>
                <CardHeader
                  description={
                    activeTrip
                      ? `Servicio ${activeTrip.reference}`
                      : "Sin servicios en curso"
                  }
                  icon={<MapPin />}
                  title="Avance autorizado"
                />
                {activeTrip ? (
                  <div className="anim-scale-in mt-4 grid grid-cols-1 gap-4">
                    <ManifestProgress
                      className="rounded-2xl border border-border bg-surface-sunken/50 px-3 py-4"
                      status={activeTrip.status}
                    />
                    {/* El mapa es una simulación (ADR-058): solo se dibuja en empresas demo. */}
                    {tenant.isDemo ? (
                      <TripMap
                        expectedDuration={activeTrip.expectedDuration}
                        routePoints={activeTrip.routePoints}
                        simulationPausedAt={activeTrip.simulationPausedAt}
                        simulationProgress={activeTrip.simulationProgress}
                        simulationStartedAt={activeTrip.simulationStartedAt}
                      />
                    ) : null}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <p className="font-mono text-sm font-bold text-foreground">
                        {activeTrip.reference}
                      </p>
                      <StatusBadge
                        label={activeTrip.customerVisibleStatus}
                        tone={tripStatusTone[activeTrip.status]}
                      />
                      {ETA_EDITABLE_TRIP_STATUSES.includes(activeTrip.status) ? (
                        <span className="flex items-center gap-1 text-sm tabular-nums text-muted-foreground">
                          <CalendarClock aria-hidden className="size-3.5" />
                          {activeTrip.eta ? `ETA ${formatDate(activeTrip.eta)}` : "Llegada por confirmar"}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-start gap-2 rounded-lg bg-surface-sunken/70 px-3 py-2.5 text-sm">
                      <Route
                        aria-hidden
                        className="mt-0.5 size-4 shrink-0 text-primary"
                      />
                      <span>
                        <span className="font-medium text-foreground">
                          Qué sigue:{" "}
                        </span>
                        <span className="text-muted-foreground">
                          {customerNextStep[activeTrip.status]}
                        </span>
                      </span>
                    </div>
                  </div>
                ) : (
                  <EmptyState
                    className="mt-4"
                    description="Cree una solicitud de transporte para iniciar su primer servicio."
                    icon={<PackageOpen />}
                    title="Aún no hay viajes para este cliente"
                  />
                )}
              </Card>

              <Card className="scroll-mt-20" id="solicitudes">
                <CardHeader
                  description="Estado de sus solicitudes enviadas."
                  icon={<Inbox />}
                  title="Solicitudes"
                />
                <div className="mt-4 grid gap-2.5">
                  {requests.length ? (
                    requests.map((request, index) => (
                      <div
                        className="anim-item flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                        key={request.id}
                        style={{ "--stagger": index } as React.CSSProperties}
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-sm font-bold text-foreground">
                            {request.reference}
                          </p>
                          <p className="mt-0.5 break-words text-sm text-muted-foreground">
                            {request.origin} → {request.destination}
                          </p>
                        </div>
                        <StatusBadge
                          label={requestStatusLabel[request.status]}
                          tone={requestStatusTone[request.status]}
                        />
                        <CustomerRequestActions
                          canAct={membership.role === "CUSTOMER_ADMIN"}
                          request={request}
                          tenantSlug={tenantSlug}
                        />
                      </div>
                    ))
                  ) : (
                    <EmptyState
                      compact
                      description={query ? NO_MATCH_HINT : "Cree su primera solicitud desde este portal."}
                      icon={<Inbox />}
                      title={query ? "Ninguna solicitud coincide" : "Sin solicitudes"}
                    />
                  )}
                </div>
                {listPagination("solicitudes")}
              </Card>
            </div>
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card className="scroll-mt-20" id="servicios">
              <CardHeader
                description="Trazabilidad autorizada de cada servicio."
                icon={<Route />}
                title="Servicios y línea de tiempo"
              />
              <div className="mt-4 grid gap-4">
                {trips.length ? (
                  trips.map((trip) => (
                    <div
                      className="rounded-lg border border-border p-4"
                      key={trip.id}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-mono text-sm font-bold text-foreground">
                          {trip.reference}
                        </p>
                        <StatusBadge
                          label={trip.customerVisibleStatus}
                          tone={tripStatusTone[trip.status]}
                        />
                        {trip.proofReady ? (
                          <a
                            className="ml-auto inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-primary transition-colors hover:text-primary-hover"
                            href={`/api/t/${tenantSlug}/proof/${trip.id}`}
                          >
                            <FileText aria-hidden className="size-4" />
                            Descargar POD
                          </a>
                        ) : null}
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {trip.origin} → {trip.destination}
                      </p>
                      {trip.status !== "CANCELLED" ? (
                        <p className="mt-2 font-mono text-[11px] tracking-[0.14em] text-faint-foreground">
                          HITO {manifestStageIndex(trip.status) + 1} DE{" "}
                          {MANIFEST_STAGES.length} ·{" "}
                          {MANIFEST_STAGES[
                            manifestStageIndex(trip.status)
                          ].toUpperCase()}
                        </p>
                      ) : null}
                      {trip.events.length ? (
                        <div className="mt-3.5 border-t border-border pt-3.5">
                          <Timeline>
                            {trip.events.map((event, eventIndex) => (
                              <TimelineItem
                                isLast={eventIndex === trip.events.length - 1}
                                key={event.id}
                                meta={formatDateShort(event.createdAt)}
                                title={event.note ?? event.toStatus}
                                tone={tripStatusTone[event.toStatus]}
                              />
                            ))}
                          </Timeline>
                        </div>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <EmptyState
                    description={query ? NO_MATCH_HINT : "Cuando su transportista confirme una solicitud, el servicio aparecerá aquí."}
                    icon={<Route />}
                    title={query ? "Ningún servicio coincide" : "Sin servicios registrados"}
                  />
                )}
              </div>
              {listPagination("servicios")}
            </Card>

            <div className="grid min-w-0 content-start gap-6">
              <Card className="scroll-mt-20" data-testid="portal-notices" id="avisos">
                <CardHeader
                  description="Confirmaciones, cambios y respuestas sobre sus solicitudes."
                  icon={<Bell />}
                  title="Avisos"
                />
                <div className="mt-4 grid gap-2.5">
                  {noticeRows.length ? (
                    noticeRows.map((notice) => (
                      <div className="rounded-lg border border-border p-3.5" key={notice.id}>
                        <p className="break-words text-sm font-semibold text-foreground">{notice.subject}</p>
                        <p className="mt-1 whitespace-pre-line break-words text-sm text-muted-foreground">{notice.body}</p>
                        <p className="mt-1.5 text-xs tabular-nums text-faint-foreground">{formatDate(notice.createdAt)}</p>
                      </div>
                    ))
                  ) : (
                    <EmptyState compact description="Aquí verá lo que su transportista le comunique." icon={<Bell />} title="Sin avisos" />
                  )}
                </div>
                {listPagination("avisos")}
              </Card>

              <Card className="scroll-mt-20" id="incidencias">
                <CardHeader
                  description="Novedades comunicadas por su transportista."
                  icon={<TriangleAlert />}
                  title="Incidencias comunicadas"
                />
                <div className="mt-4 grid gap-2.5">
                  {incidents.length ? (
                    incidents.map((incident) => (
                      <div
                        className="rounded-lg border border-warning/25 bg-warning-soft/40 p-3.5"
                        key={incident.id}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-sm font-semibold text-foreground">
                            {incident.category}
                          </p>
                          <StatusBadge
                            label={incidentStatusLabel[incident.status]}
                            tone={incidentStatusTone[incident.status]}
                          />
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {incident.customerMessage}
                        </p>
                        <p className="mt-1.5 text-xs tabular-nums text-faint-foreground">
                          {formatDateShort(incident.createdAt)}
                        </p>
                      </div>
                    ))
                  ) : (
                    <EmptyState
                      compact
                      description={query ? NO_MATCH_HINT : "Su operación no registra novedades."}
                      icon={<CheckCircle2 />}
                      title={query ? "Ninguna incidencia coincide" : "Sin incidencias visibles"}
                    />
                  )}
                </div>
                {listPagination("incidencias")}
              </Card>

              <Card className="scroll-mt-20" id="documentos">
                <CardHeader
                  description="Pruebas de entrega y evidencias autorizadas."
                  icon={<FileText />}
                  title="Documentos autorizados"
                />
                <div className="mt-4 grid gap-2.5">
                  {documents.length ? (
                    documents.map((document) => (
                      <DocumentCard
                        createdAt={document.createdAt}
                        filename={document.filename}
                        href={`/api/t/${tenantSlug}/documents/${document.id}`}
                        key={document.id}
                        label={documentLabel(document.filename)}
                        mimeType={document.mimeType}
                      />
                    ))
                  ) : (
                    <EmptyState
                      compact
                      description={query ? NO_MATCH_HINT : "Los documentos de sus servicios cerrados aparecerán aquí."}
                      icon={<FileText />}
                      title={query ? "Ningún documento coincide" : "Sin documentos autorizados"}
                    />
                  )}
                </div>
                {listPagination("documentos")}
              </Card>
            </div>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5 text-xs text-faint-foreground">
            <p>
              {tenant.branding?.footerText ??
                "Tecnología desarrollada por NCI Automation"}
            </p>
            {tenant.branding?.supportMail && !isUnconfiguredSupportMail(tenant.branding.supportMail) ? (
              <p>
                Soporte:{" "}
                <span className="font-mono">{tenant.branding.supportMail}</span>
              </p>
            ) : null}
          </footer>
        </div>
      </AppShell>
    </TenantBrandingProvider>
  );
}
