import { ArrowLeft, FileText, Inbox, Package, PencilLine, Route } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CustomerRequestActions } from "@/components/portal/customer-request-actions";
import { portalNavGroups } from "@/components/portal/portal-nav";
import { PortalRequestForm } from "@/components/portal/portal-request-form";
import { PortalTripCrew } from "@/components/portal/portal-trip-crew";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  DefinitionList,
  PageHeader,
  StatusBadge,
  TenantBrandingProvider,
  Timeline,
  TimelineItem,
} from "@/components/ui";
import { cargoContact, containerDetails } from "@/lib/domain/cargo-summary";
import { portalRequestValues } from "@/lib/domain/portal-request-values";
import { portalTimeline } from "@/lib/domain/portal-timeline";
import { toRecordId } from "@/lib/ids";
import { updateDraftRequestAction } from "@/lib/server/actions";
import { requireCustomerMembership } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { hasPlanFeature } from "@/lib/server/plan-features";
import { portalListFilters } from "@/lib/server/portal-search";
import { customerRoleLabel, requestStatusLabel, requestStatusTone, tripStatusTone } from "@/lib/ui/status";
import { formatDate, formatDateShort } from "@/lib/utils";

export const metadata = { title: "Detalle de la solicitud" };

export default async function PortalRequestPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; requestId: string }>;
}) {
  const { tenantSlug, requestId } = await params;
  const { tenant, customerAccount, membership } = await requireCustomerMembership(tenantSlug);
  const basePath = `/t/${tenantSlug}/portal`;
  // Sin portal en el plan, la página principal lo explica.
  if (!(await hasPlanFeature(tenant.id, "portal"))) redirect(basePath);
  const db = getDb();
  const own = { tenantId: tenant.id, customerAccountId: customerAccount.id };
  // Solo lo que también sale en la lista: de esta empresa y de esta cuenta. Nunca las notas internas.
  const request = await db.serviceRequest.findFirst({
    where: { AND: [portalListFilters(own, null).requests, { id: toRecordId(requestId) }] },
    include: {
      serviceType: { select: { name: true } },
      trip: {
        select: {
          id: true,
          tenantId: true,
          customerAccountId: true,
          reference: true,
          status: true,
          customerVisibleStatus: true,
          scheduledAt: true,
          proofReady: true,
          driver: { select: { name: true } },
          vehicle: { select: { code: true, plate: true } },
          events: { where: { visibleToCustomer: true }, orderBy: { createdAt: "desc" }, take: 20 },
        },
      },
    },
  });
  if (!request) notFound();
  const canAct = membership.role === "CUSTOMER_ADMIN";
  const trip = request.trip?.tenantId === own.tenantId && request.trip.customerAccountId === own.customerAccountId ? request.trip : null;
  const editableDraft = canAct && request.status === "DRAFT";
  const serviceTypes = editableDraft
    ? await db.serviceType.findMany({ where: { tenantId: tenant.id, active: true }, orderBy: { name: "asc" } })
    : [];
  const contact = cargoContact(request.cargoDetails);
  const cargo = containerDetails(request.cargoDetails);
  const steps = trip ? portalTimeline(trip.events) : [];

  return (
    <TenantBrandingProvider branding={tenant.branding}>
      <AppShell
        brandContext="Portal de servicios"
        brandName={tenant.branding?.wordmark ?? tenant.name}
        navGroups={portalNavGroups(tenantSlug, canAct)}
        screenSearch={false}
        user={{ name: customerAccount.name, role: customerRoleLabel[membership.role] }}
      >
        <div className="anim-page grid gap-6">
          <PageHeader
            breadcrumbs={[{ label: tenant.name }, { label: "Portal cliente", href: basePath }, { label: request.reference }]}
            meta={<StatusBadge label={requestStatusLabel[request.status]} tone={requestStatusTone[request.status]} />}
            title={`Solicitud ${request.reference}`}
          />
          <Link className="inline-flex min-h-10 items-center gap-1.5 justify-self-start text-sm font-semibold text-primary" href={`${basePath}#solicitudes`}>
            <ArrowLeft aria-hidden className="size-4" />
            Volver a sus solicitudes
          </Link>

          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card data-testid="portal-request-detail">
              <CardHeader icon={<Inbox />} title="Datos de la solicitud" />
              <DefinitionList
                className="mt-4"
                items={[
                  { term: "Servicio", description: request.serviceType.name },
                  { term: "Origen", description: request.origin },
                  { term: "Destino", description: request.destination },
                  { term: "Fecha requerida", description: formatDate(request.requestedDate) },
                  { term: "Prioridad", description: request.priority === "URGENT" ? "Urgente" : "Normal" },
                  { term: "Contacto en sitio", description: [contact.name, contact.phone].filter(Boolean).join(" · ") },
                  {
                    term: "Instrucciones",
                    description: request.customerNotes ? <span className="whitespace-pre-line">{request.customerNotes}</span> : null,
                  },
                ]}
              />
              <div className="mt-4">
                <CustomerRequestActions canAct={canAct} draftInForm={editableDraft} request={request} tenantSlug={tenantSlug} />
              </div>
            </Card>

            <div className="grid min-w-0 content-start gap-6">
              <Card data-testid="portal-request-cargo">
                <CardHeader icon={<Package />} title="Datos de la carga" />
                {cargo.length ? (
                  <DefinitionList className="mt-4" items={cargo.map((row) => ({ term: row.label, description: row.value }))} />
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">Esta solicitud no trae datos de contenedor.</p>
                )}
              </Card>

              {trip ? (
                <Card data-testid="portal-request-trip">
                  <CardHeader description={`Programado para el ${formatDate(trip.scheduledAt)}`} icon={<Route />} title={`Servicio ${trip.reference}`} />
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <StatusBadge label={trip.customerVisibleStatus} tone={tripStatusTone[trip.status]} />
                    {trip.proofReady ? (
                      <a
                        className="ml-auto inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-primary"
                        href={`/api/t/${tenantSlug}/proof/${trip.id}`}
                      >
                        <FileText aria-hidden className="size-4" />
                        Descargar POD
                      </a>
                    ) : null}
                  </div>
                  {trip.status !== "CANCELLED" ? <PortalTripCrew driver={trip.driver} vehicle={trip.vehicle} /> : null}
                  {steps.length ? (
                    <div className="mt-3.5 border-t border-border pt-3.5">
                      <Timeline>
                        {steps.map((step, index) => (
                          <TimelineItem
                            isLast={index === steps.length - 1}
                            key={step.id}
                            meta={formatDateShort(step.createdAt)}
                            title={step.title}
                            tone={tripStatusTone[step.toStatus]}
                          />
                        ))}
                      </Timeline>
                    </div>
                  ) : null}
                </Card>
              ) : null}
            </div>
          </div>

          {editableDraft ? (
            <Card data-testid="portal-draft-editor">
              <CardHeader
                description="Todavía no lo ve su transportista. Complételo y envíelo cuando esté listo."
                icon={<PencilLine />}
                title="Seguir el borrador"
              />
              <PortalRequestForm
                action={updateDraftRequestAction.bind(null, tenantSlug, request.id)}
                draftLabel="Guardar borrador"
                resetOnSuccess={false}
                serviceTypes={serviceTypes}
                submitLabel="Enviar a operaciones"
                values={portalRequestValues(request)}
              />
            </Card>
          ) : null}
        </div>
      </AppShell>
    </TenantBrandingProvider>
  );
}
