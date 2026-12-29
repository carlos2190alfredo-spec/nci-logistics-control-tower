import {
  Bell,
  CalendarClock,
  CheckCircle2,
  FileText,
  Inbox,
  MapPin,
  PackageOpen,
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
import { CustomerRequestActions } from "@/components/portal/customer-request-actions";
import { PortalCargoLine } from "@/components/portal/portal-cargo-line";
import { PortalContacts } from "@/components/portal/portal-contacts";
import { portalNavGroups } from "@/components/portal/portal-nav";
import { PortalRequestForm, type PortalRequestValues } from "@/components/portal/portal-request-form";
import { PortalTripCrew } from "@/components/portal/portal-trip-crew";
import { TripMap } from "@/components/trip-map";
import {
  Card,
  CardHeader,
  DocumentCard,
  EmptyState,
  MetricCard,
  PageHeader,
  Pagination,
  SegmentedLinks,
  StatusBadge,
  TenantBrandingProvider,
  Timeline,
  TimelineItem,
} from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { isLocalEnv } from "@/lib/app-env";
import { createServiceRequestAction } from "@/lib/server/actions";
import type { ServiceRequestStatus } from "@/generated/prisma";
import { portalTimeline } from "@/lib/domain/portal-timeline";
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

/** En local el formulario trae datos de ejemplo (las pruebas E2E dependen de ellos); fuera de local arranca vacío. */
const DEMO_REQUEST_VALUES: PortalRequestValues = {
  origin: "Manzanillo International Terminal",
  destination: "Puerto de Balboa",
  containerNumber: "NCIU7654321",
  containerSize: "40HC",
  containerType: "Dry",
  shippingLine: "Naviera Demo",
  terminal: "MIT",
  sealNumber: "SELLO-123",
  bookingReference: "BOOK-DEMO-001",
  contactName: "Coordinador Demo",
  contactPhone: "+50760000000",
};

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
  // Filtro por estado de «Solicitudes»: solo cambia esa lista.
  const rawStatus = typeof sp.estado === "string" ? sp.estado : "";
  const requestStatus = Object.hasOwn(requestStatusLabel, rawStatus) ? (rawStatus as ServiceRequestStatus) : null;
  const requestWhere = requestStatus ? { AND: [matching.requests, { status: requestStatus }] } : matching.requests;
  // Los avisos no entran en la búsqueda.
  const notices = portalNoticeFilter(own, customerAccount.name);
  const tripInclude = {
    events: {
      where: { visibleToCustomer: true },
      orderBy: { createdAt: "desc" as const },
      take: 8,
    },
    proof: true,
    // Hacia el cliente solo salen el nombre del conductor, el código y la placa de la unidad.
    driver: { select: { name: true } },
    vehicle: { select: { code: true, plate: true } },
    serviceRequest: { select: { cargoDetails: true } },
  };
  const [serviceTypes, requestCount, tripCount, incidentMatches, documentMatches, incidentCount, documentCount, activeCount, completedCount, noticeCount, statusCounts, contacts] =
    await Promise.all([
      db.serviceType.findMany({ where: { tenantId: tenant.id, active: true }, orderBy: { name: "asc" } }),
      db.serviceRequest.count({ where: requestWhere }),
      db.trip.count({ where: matching.trips }),
      db.incident.count({ where: matching.incidents }),
      db.document.count({ where: matching.documents }),
      db.incident.count({ where: everything.incidents }),
      db.document.count({ where: everything.documents }),
      db.trip.count({ where: { ...own, status: { notIn: ["CLOSED", "CANCELLED"] } } }),
      db.trip.count({ where: { ...own, status: "CLOSED" } }),
      db.notificationDelivery.count({ where: notices }),
      db.serviceRequest.groupBy({ by: ["status"], where: matching.requests, orderBy: { status: "asc" }, _count: { _all: true } }),
      db.customerContact.findMany({ where: own, orderBy: [{ name: "asc" }, { id: "asc" }], take: 50 }),
    ]);
  const matchingRequests = statusCounts.reduce((sum, row) => sum + row._count._all, 0);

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
      where: requestWhere,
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
            if (requestStatus) params.set("estado", requestStatus);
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
  // Cada sección es un ancla de esta página (ADR-080).
  const canRequest = membership.role === "CUSTOMER_ADMIN";
  const navGroups = portalNavGroups(tenantSlug, canRequest);
  const statusHref = (status: ServiceRequestStatus | null) => {
    const params = new URLSearchParams(query ? { q: query } : undefined);
    if (status) params.set("estado", status);
    const search = params.toString();
    return `${basePath}${search ? `?${search}` : ""}#solicitudes`;
  };
  const statusFilters = [
    { label: "Todas", href: statusHref(null), active: !requestStatus, count: matchingRequests },
    ...statusCounts.map((row) => ({
      label: requestStatusLabel[row.status],
      href: statusHref(row.status),
      active: requestStatus === row.status,
      count: row._count._all,
    })),
  ];
  const searchResults = [
    { id: "solicitudes", label: "Solicitudes", total: matchingRequests },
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
              <PortalRequestForm
                action={createServiceRequestAction.bind(null, tenantSlug)}
                draftLabel="Guardar borrador"
                serviceTypes={serviceTypes}
                submitLabel="Crear solicitud"
                values={isLocalEnv() ? DEMO_REQUEST_VALUES : undefined}
              />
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
                {statusCounts.length > 1 || requestStatus ? (
                  <SegmentedLinks className="mt-4" items={statusFilters} label="Filtrar solicitudes por estado" />
                ) : null}
                <div className="mt-4 grid gap-2.5">
                  {requests.length ? (
                    requests.map((request, index) => (
                        <div
                          className="anim-item flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"
                          key={request.id}
                          style={{ "--stagger": index } as React.CSSProperties}
                        >
                          <div className="min-w-0">
                            <Link className="group inline-flex min-h-8 flex-wrap items-center gap-x-2" href={`${basePath}/requests/${request.id}`}>
                              <span className="font-mono text-sm font-bold text-foreground group-hover:underline">{request.reference}</span>
                              <span className="text-xs font-semibold text-primary">Ver detalle</span>
                            </Link>
                            <p className="mt-0.5 break-words text-sm text-muted-foreground">
                              {request.origin} → {request.destination}
                            </p>
                            <PortalCargoLine cargoDetails={request.cargoDetails} />
                          </div>
                          <StatusBadge
                            label={requestStatusLabel[request.status]}
                            tone={requestStatusTone[request.status]}
                          />
                          <CustomerRequestActions
                            canAct={canRequest}
                            request={request}
                            tenantSlug={tenantSlug}
                          />
                        </div>
                    ))
                  ) : (
                    <EmptyState
                      compact
                      description={requestStatus ? "Elija «Todas» para ver las demás." : query ? NO_MATCH_HINT : "Cree su primera solicitud desde este portal."}
                      icon={<Inbox />}
                      title={requestStatus ? "Ninguna solicitud en ese estado" : query ? "Ninguna solicitud coincide" : "Sin solicitudes"}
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
                        <PortalTripCrew driver={trip.driver} testId={`portal-crew-${trip.id}`} vehicle={trip.vehicle} />
                      ) : null}
                      <PortalCargoLine cargoDetails={trip.serviceRequest?.cargoDetails} />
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
                            {portalTimeline(trip.events).map((step, stepIndex, steps) => (
                              <TimelineItem
                                isLast={stepIndex === steps.length - 1}
                                key={step.id}
                                meta={formatDateShort(step.createdAt)}
                                title={step.title}
                                tone={tripStatusTone[step.toStatus]}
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

              <PortalContacts canManage={canRequest} contacts={contacts} tenantSlug={tenantSlug} />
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
