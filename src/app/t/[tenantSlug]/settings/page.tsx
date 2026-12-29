import { INTEGRATIONS_AVAILABLE } from "@/lib/integrations/registry";
import { Building2, Gauge, Mail, Palette, ToggleRight } from "lucide-react";
import { TenantShell } from "@/components/shell/tenant-shell";
import { Badge, BrandMark, Card, CardHeader, CheckboxField, Field, PageHeader, ServerForm, SubmitButton } from "@/components/ui";
import { readEmailPrefs } from "@/lib/domain/party-mail";
import { readExpiryReminderPref } from "@/lib/domain/expiry-reminders";
import {
  removeTenantLogoAction,
  updateBrandingAction,
  updateCompanyDataAction,
  updateEmailPrefsAction,
  updateExpiryRemindersAction,
  updateSupportMailAction,
  uploadTenantLogoAction,
} from "@/lib/server/settings-actions";
import { isUnconfiguredSupportMail } from "@/lib/server/support-mail-rules";
import { requireTenantPermission } from "@/lib/server/auth";
import { ModulesCard } from "@/components/tenant/modules-card";
import { getDb } from "@/lib/server/db";
import { OPTIONAL_MODULE_KEYS } from "@/lib/modules";
import { isModuleLocked, resolveAvailableModules } from "@/lib/server/modules";
import { PLAN_FEATURE_LABEL, PLAN_FEATURES, planFeatureMessage, readTenantPlan } from "@/lib/server/plan-features";
import { getPlanUsage } from "@/lib/server/plan-limits";
import { cn } from "@/lib/utils";

export const metadata = { title: "Configuración" };

function UsageBar({ label, used, max }: { label: string; used: number; max: number }) {
  const percent = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  const nearLimit = percent >= 80;

  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-foreground">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {used}/{max}
        </span>
      </div>
      <div aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-sunken">
        <div
          className={cn("h-full rounded-full transition-[width] duration-300", nearLimit ? "bg-warning" : "bg-primary")}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export default async function TenantSettingsPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  const db = getDb();
  const [fullTenant, { features, access }, { usage }] = await Promise.all([
    db.tenant.findUniqueOrThrow({
      where: { id: tenant.id },
      include: { branding: true, settings: true, plan: true },
    }),
    readTenantPlan(tenant.id, db),
    getPlanUsage(db, tenant.id),
  ]);
  const basePath = `/t/${tenantSlug}`;
  // Los módulos opcionales tienen su propia tarjeta («Módulos»); aquí solo van las funciones del plan, leídas del plan
  // actual (AUTZ-06) y no de las copias que se hacían al crear la empresa.
  const planFeatures = [
    ...PLAN_FEATURES.map((feature) => ({ key: feature, label: PLAN_FEATURE_LABEL[feature], included: access.has(feature) })),
    ...(INTEGRATIONS_AVAILABLE ? [{ key: "integrations", label: "Integraciones", included: fullTenant.plan.integrationsEnabled }] : []),
  ];
  const atDocumentLimit = usage.documents >= fullTenant.plan.maxDocuments;
  const emailPrefs = readEmailPrefs(fullTenant.settings?.notificationPrefs);
  const canBrand = access.has("branding");

  return (
    <TenantShell role={membership.role} tenant={tenant} userName={user.name}>
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: tenant.name, href: basePath }, { label: "Configuración" }]}
          description="Identidad visual, plan contratado, límites de uso y funciones habilitadas."
          title={`${tenant.name} - Configuración`}
        />

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <div className="grid gap-6">
            <Card>
              <CardHeader
                description="Encabezan el comprobante de entrega (PDF) que reciben sus clientes."
                icon={<Building2 />}
                title="Datos de la empresa"
              />
              <div className="mt-4">
                <ServerForm action={updateCompanyDataAction.bind(null, tenantSlug)} className="grid gap-3" resetOnSuccess={false} testId="company-data-form">
                  <Field defaultValue={fullTenant.legalName} label="Razón social" maxLength={200} name="legalName" />
                  <Field defaultValue={fullTenant.taxId ?? ""} label="RUC" maxLength={50} name="taxId" required={false} />
                  <Field defaultValue={fullTenant.branding?.phone ?? ""} label="Teléfono" maxLength={40} name="phone" required={false} type="tel" />
                  <Field defaultValue={fullTenant.branding?.address ?? ""} label="Dirección" maxLength={200} name="address" required={false} />
                  <SubmitButton>Guardar datos</SubmitButton>
                </ServerForm>
              </div>
            </Card>

            <Card>
              <CardHeader
                description="Logotipo, colores y textos de su empresa."
                icon={<Palette />}
                title="Identidad visual"
              />
              <div className="mt-4 grid gap-3">
                <div className="grid gap-2 border-b border-border pb-4">
                  <div className="flex items-center gap-3">
                    <BrandMark name={tenant.name} size="lg" />
                    <p className="text-sm text-muted-foreground">
                      {fullTenant.branding?.logoKey
                        ? "Este logotipo se ve en el menú y en el portal de sus clientes."
                        : "Sin logotipo se muestran las iniciales."}
                    </p>
                  </div>
                  {canBrand ? (
                    <ServerForm action={uploadTenantLogoAction.bind(null, tenantSlug)} className="grid gap-2" testId="logo-form">
                      <Field
                        accept="image/png,image/jpeg"
                        help="PNG o JPG de hasta 3 MB. Se muestra en un cuadro pequeño: funciona mejor uno cuadrado."
                        label="Logotipo"
                        name="logo"
                        type="file"
                      />
                      <SubmitButton variant="secondary">Subir logotipo</SubmitButton>
                    </ServerForm>
                  ) : (
                    <p className="text-sm text-muted-foreground">{planFeatureMessage("branding")}</p>
                  )}
                  {fullTenant.branding?.logoKey ? (
                    <ServerForm action={removeTenantLogoAction.bind(null, tenantSlug)} className="grid">
                      <SubmitButton variant="ghost">Quitar logotipo</SubmitButton>
                    </ServerForm>
                  ) : null}
                </div>
                {canBrand ? (
                  <ServerForm action={updateBrandingAction.bind(null, tenantSlug)} className="grid gap-3" resetOnSuccess={false} testId="branding-form">
                    <Field
                      defaultValue={fullTenant.branding?.wordmark ?? tenant.name}
                      help="Encabeza el portal de sus clientes y sus documentos PDF."
                      label="Nombre visible"
                      maxLength={60}
                      name="wordmark"
                    />
                    <Field
                      defaultValue={fullTenant.branding?.primary ?? "#0f2d46"}
                      inputClassName="h-11 cursor-pointer p-1"
                      label="Color principal"
                      name="primary"
                      type="color"
                    />
                    <p className="text-sm text-muted-foreground">Elija un color oscuro: lleva texto blanco encima y se usa como color de texto en los PDF.</p>
                    <Field
                      defaultValue={fullTenant.branding?.footerText ?? "Tecnología desarrollada por NCI Automation"}
                      label="Pie de página del portal"
                      maxLength={200}
                      name="footerText"
                    />
                    <SubmitButton>Guardar marca</SubmitButton>
                  </ServerForm>
                ) : null}
                <ServerForm action={updateSupportMailAction.bind(null, tenantSlug)} className="grid gap-2" resetOnSuccess={false}>
                  <Field
                    defaultValue={isUnconfiguredSupportMail(fullTenant.branding?.supportMail) ? "" : fullTenant.branding?.supportMail}
                    help="A este correo llegan los avisos de solicitudes, asignaciones y entregas, y es el contacto que ven sus clientes en el portal."
                    label="Correo de soporte y operaciones"
                    name="supportMail"
                    placeholder="operaciones@suempresa.com"
                    type="email"
                  />
                  {isUnconfiguredSupportMail(fullTenant.branding?.supportMail) ? (
                    <p className="text-sm text-warning-strong">Aún no está configurado: sin él, los avisos por correo no se envían.</p>
                  ) : null}
                  <SubmitButton>Guardar correo</SubmitButton>
                </ServerForm>
              </div>
            </Card>

            <Card>
              <CardHeader
                description="Avisos por correo sobre solicitudes y viajes. Apagados mientras no los encienda."
                icon={<Mail />}
                title="Correos a clientes y conductores"
              />
              <div className="mt-4">
                {access.has("notifications") ? (
                  <ServerForm action={updateEmailPrefsAction.bind(null, tenantSlug)} className="grid gap-2" resetOnSuccess={false} testId="email-prefs-form">
                    <CheckboxField
                      defaultChecked={emailPrefs.emailCustomers}
                      help="Solicitud confirmada, rechazada o con datos pendientes; viaje reprogramado o cancelado; comprobante de entrega disponible. Van al correo de contacto del cliente y a quien pidió el servicio en el portal."
                      label="Enviar correos a clientes"
                      name="emailCustomers"
                    />
                    <CheckboxField
                      defaultChecked={emailPrefs.emailDrivers}
                      help="Viaje asignado, reprogramado, retirado o cancelado. Van al usuario unido a cada conductor."
                      label="Enviar correos a conductores"
                      name="emailDrivers"
                    />
                    <SubmitButton>Guardar correos</SubmitButton>
                  </ServerForm>
                ) : (
                  <p className="text-sm text-muted-foreground">{planFeatureMessage("notifications")}</p>
                )}
              </div>
            </Card>

            {access.has("notifications") ? (
              <Card>
                <CardHeader
                  description="Para su equipo, una vez al día. Apagados mientras no los encienda."
                  icon={<Mail />}
                  title="Recordatorios de vencimientos"
                />
                <ServerForm
                  action={updateExpiryRemindersAction.bind(null, tenantSlug)}
                  className="mt-4 grid gap-2"
                  resetOnSuccess={false}
                  testId="expiry-reminders-form"
                >
                  <CheckboxField
                    defaultChecked={readExpiryReminderPref(fullTenant.settings?.notificationPrefs)}
                    help="Documentos de cumplimiento, servicios de la flota y límites de contenedores. Cada persona recibe solo lo que le toca resolver, y cada vencimiento se avisa una vez por plazo."
                    label="Enviar recordatorios de vencimientos"
                    name="emailExpiryReminders"
                  />
                  <SubmitButton>Guardar recordatorios</SubmitButton>
                </ServerForm>
              </Card>
            ) : null}
          </div>

          <div className="grid gap-6">
            <Card>
              <CardHeader
                description={`Plan ${fullTenant.plan.code} y consumo actual de los límites.`}
                icon={<Gauge />}
                title="Plan y límites"
              />
              <div className="mt-4 grid gap-4">
                <UsageBar label="Usuarios activos" max={fullTenant.plan.maxUsers} used={usage.users} />
                <UsageBar label="Conductores activos" max={fullTenant.plan.maxDrivers} used={usage.drivers} />
                <UsageBar label="Vehículos activos" max={fullTenant.plan.maxVehicles} used={usage.vehicles} />
                <UsageBar label="Clientes activos" max={fullTenant.plan.maxCustomers} used={usage.customers} />
                <UsageBar label="Documentos" max={fullTenant.plan.maxDocuments} used={usage.documents} />
                {access.waives("users") && access.waives("drivers") ? (
                  <p className="text-xs text-muted-foreground">A su empresa no se le aplica el límite de usuarios ni de conductores.</p>
                ) : null}
                {atDocumentLimit ? (
                  <p className="text-sm text-warning-strong" data-testid="document-limit-warning">
                    Alcanzó el número de documentos de su plan: ya no se pueden adjuntar fotos de oficina a los viajes. Las fotos
                    del conductor, los comprobantes de entrega y cumplimiento no se bloquean. Para ampliarlo, escriba a NCI
                    Automation.
                  </p>
                ) : null}
              </div>
            </Card>

            <ModulesCard
              enabled={resolveAvailableModules(features, access.excludedModules)}
              notInPlan={access.excludedModules}
              locked={OPTIONAL_MODULE_KEYS.filter(isModuleLocked)}
              tenantSlug={tenantSlug}
            />

            <Card>
              <CardHeader description="Funciones incluidas en el plan contratado." icon={<ToggleRight />} title="Funciones" />
              <div className="mt-4 flex flex-wrap gap-2">
                {planFeatures.map((feature) => (
                  <Badge key={feature.key} tone={feature.included ? "success" : "neutral"}>
                    {feature.label}: {feature.included ? "Incluida" : "No incluida en su plan"}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </TenantShell>
  );
}
