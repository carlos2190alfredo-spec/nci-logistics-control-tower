import Link from "next/link";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  LifeBuoy,
  MessageSquare,
  PlusCircle,
  Route,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/shell/app-shell";
import { getPlatformNavGroups, platformRoleLabel } from "@/lib/ui/platform-nav";
import {
  Alert,
  Card,
  CardHeader,
  DataTable,
  MetricCard,
  PageHeader,
  SelectField,
  StatusBadge,
  SubmitButton,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
  ActionForm,
} from "@/components/ui";
import { buttonStyles } from "@/components/ui/button-styles";
import { startSupportSessionAction } from "@/lib/server/support-actions";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { OPEN_FEEDBACK_STATUSES } from "@/lib/ui/feedback";
import { tenantStatusLabel, tenantStatusTone } from "@/lib/ui/status";

export const metadata = { title: "Plataforma" };

export default async function PlatformPage() {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const db = getDb();
  // Las cifras y el selector de soporte salen de TODAS las empresas; la tabla, solo de las más nuevas.
  const [tenants, allTenants, active, trips, members, openFeedback] = await Promise.all([
    db.tenant.findMany({
      include: { plan: true, _count: { select: { trips: true, customers: true, memberships: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    db.tenant.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.tenant.count({ where: { status: "ACTIVE" } }),
    db.trip.count(),
    db.tenantMembership.count(),
    db.tenantFeedback.count({ where: { status: { in: OPEN_FEEDBACK_STATUSES } } }),
  ]);
  const totalTenants = allTenants.length;
  const suspended = totalTenants - active;

  return (
    <AppShell
      brandContext="Panel de plataforma"
      brandName="NCI Automation"
      navGroups={getPlatformNavGroups()}
      user={{ name: user.name, role: user.platformRole ? platformRoleLabel[user.platformRole] : "Plataforma" }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[{ label: "NCI Automation" }, { label: "Plataforma" }]}
          description="Administración general de empresas, planes y soporte de NCI Automation."
          title="Panel de Plataforma"
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <MetricCard hint="Empresas logísticas registradas" icon={<Building2 />} label="Empresas" tone="primary" value={totalTenants} />
          <MetricCard
            hint={suspended > 0 ? `${suspended} fuera de servicio` : "Toda la base operativa"}
            icon={<CheckCircle2 />}
            label="Empresas activas"
            tone="success"
            value={active}
          />
          <MetricCard hint="Membresías en todas las empresas" icon={<Users />} label="Usuarios" value={members} />
          <MetricCard hint="Histórico en la plataforma" icon={<Route />} label="Viajes procesados" value={trips} />
          <MetricCard
            hint="Sin resolver"
            href="/platform/feedback"
            icon={<MessageSquare />}
            label="Comentarios abiertos"
            tone={openFeedback > 0 ? "warning" : "default"}
            value={openFeedback}
          />
        </div>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)]">
          <Card className="scroll-mt-20" id="tenants">
            <CardHeader
              description="Estado, plan y volumen operativo por empresa."
              icon={<Building2 />}
              title="Empresas recientes"
            />
            <div className="mt-4">
              <DataTable caption="Listado de empresas registradas en la plataforma">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Empresa</TableHeaderCell>
                    {/* Estado y plan juntos: con una columna cada uno, «Ver» quedaba fuera a 1440 px. */}
                    <TableHeaderCell>Estado y plan</TableHeaderCell>
                    <TableHeaderCell className="text-right">Usuarios</TableHeaderCell>
                    <TableHeaderCell className="text-right">Clientes</TableHeaderCell>
                    <TableHeaderCell className="text-right">Viajes</TableHeaderCell>
                    <TableHeaderCell>
                      <span className="sr-only">Acciones</span>
                    </TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {tenants.map((tenant) => (
                    <TableRow key={tenant.id}>
                      <TableCell>
                        <Link className="font-semibold text-foreground hover:text-primary transition-colors" href={`/platform/tenants/${tenant.id}`}>
                          {tenant.name}
                        </Link>
                        <p className="text-xs text-faint-foreground">/{tenant.slug}</p>
                      </TableCell>
                      <TableCell>
                        <StatusBadge label={tenantStatusLabel[tenant.status]} tone={tenantStatusTone[tenant.status]} />
                        <span className="mt-1 block text-xs text-muted-foreground">{tenant.plan.name}</span>
                      </TableCell>
                      <TableCell className="text-right" numeric>
                        {tenant._count.memberships}
                      </TableCell>
                      <TableCell className="text-right" numeric>
                        {tenant._count.customers}
                      </TableCell>
                      <TableCell className="text-right" numeric>
                        {tenant._count.trips}
                      </TableCell>
                      <TableCell>
                        <Link
                          className="inline-flex items-center gap-1 font-semibold text-primary transition-colors hover:text-primary-hover"
                          href={`/platform/tenants/${tenant.id}`}
                        >
                          Ver
                          <ArrowRight aria-hidden className="size-3.5" />
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
              {totalTenants > 10 && (
                <div className="mt-3 text-right">
                  <Link className="text-sm font-semibold text-primary hover:text-primary-hover" href="/platform/tenants">
                    Ver todas las empresas ({totalTenants})
                  </Link>
                </div>
              )}
            </div>
          </Card>

          <div className="grid gap-6">
            <Card>
              <CardHeader
                description="Alta de una nueva empresa logística con su plan."
                icon={<PlusCircle />}
                title="Crear empresa"
              />
              <div className="mt-4">
                <Link className={buttonStyles({ variant: "primary" })} href="/platform/tenants/new">
                  <PlusCircle aria-hidden className="size-4" />
                  Crear nueva empresa
                </Link>
              </div>
            </Card>

            <Card className="scroll-mt-20" id="soporte">
              <CardHeader
                description="Acceso temporal al espacio de una empresa para asistencia."
                icon={<LifeBuoy />}
                title="Modo soporte auditado"
              />
              <ActionForm action={startSupportSessionAction} className="mt-4 grid gap-3.5">
                <SelectField label="Empresa" name="tenantId">
                  {allTenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {tenant.name}
                    </option>
                  ))}
                </SelectField>
                <TextArea
                  help="El motivo queda registrado en la bitácora de auditoría."
                  label="Motivo obligatorio"
                  name="reason"
                  required
                />
                <SelectField help="La sesión se cierra sola al vencer." label="Duración" name="durationMinutes">
                  <option value="30">30 minutos</option>
                  <option value="60">1 hora</option>
                  <option value="120">2 horas</option>
                  <option value="240">4 horas</option>
                </SelectField>
                <Alert tone="warning">
                  Deja constancia visible para la empresa y queda auditada. No da acceso a sus datos: las pantallas de
                  plataforma ya leen la ficha, la auditoría y el feedback de cada empresa.
                </Alert>
                <SubmitButton variant="accent">Entrar en soporte</SubmitButton>
              </ActionForm>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
