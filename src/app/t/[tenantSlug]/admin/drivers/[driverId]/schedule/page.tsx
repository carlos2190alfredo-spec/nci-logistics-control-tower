import { isUuid } from "@/lib/ids";
import { Calendar, Clock, Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import {
  Card,
  CardHeader,
  EmptyState,
  Field,
  PageHeader,
  SelectField,
  ServerForm,
  StatusBadge,
  SubmitButton,
  TextArea,
  DataTable,
  TableHead,
  TableBody,
  TableRow,
  TableHeaderCell,
  TableCell,
  ConfirmSubmit,
  ActionForm,
} from "@/components/ui";
import { getTenantAdminNavGroups } from "@/lib/ui/tenant-admin-nav";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { tenantRoleLabel } from "@/lib/ui/status";
import {
  saveDriverScheduleAction,
  addAvailabilityExceptionAction,
  deleteAvailabilityExceptionAction,
} from "@/lib/server/driver-schedule-actions";
import { Collapsible } from "@/components/ui/collapsible";
import { DAY_LABELS, WEEK_DAYS } from "@/lib/drivers/schedule";

export const metadata = { title: "Horario del conductor" };

const EXCEPTION_TYPE_LABELS: Record<string, string> = {
  DAY_OFF: "Día libre",
  VACATION: "Vacaciones",
  SICK_LEAVE: "Incapacidad",
  EXTRA_SHIFT: "Turno extra",
  CUSTOM_UNAVAILABLE: "No disponible",
};

export default async function DriverSchedulePage({
  params,
}: {
  params: Promise<{ tenantSlug: string; driverId: string }>;
}) {
  const { tenantSlug, driverId } = await params;
  if (!isUuid(driverId)) notFound();
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER",
    "TENANT_ADMIN",
    "OPERATIONS_MANAGER",
  ]);

  const db = getDb();

  const driver = await db.driver.findFirst({
    where: { id: driverId, tenantId: tenant.id },
  });
  if (!driver) notFound();

  const schedules = await db.driverWorkSchedule.findMany({
    where: { tenantId: tenant.id, driverId: driver.id },
    orderBy: { dayOfWeek: "asc" },
  });

  const exceptions = await db.driverAvailabilityException.findMany({
    where: { tenantId: tenant.id, driverId: driver.id },
    orderBy: { date: "desc" },
    take: 20,
  });

  const todayTrips = await db.trip.count({
    where: {
      tenantId: tenant.id,
      driverId: driver.id,
      status: { notIn: ["CANCELLED", "CLOSED"] },
    },
  });

  const scheduleMap = new Map(schedules.map((s) => [s.dayOfWeek, s]));

  const basePath = `/t/${tenantSlug}/admin`;
  const navGroups = getTenantAdminNavGroups(tenantSlug);

  return (
    <AppShell
      brandContext="Administración"
      brandName={tenant.name}
      navGroups={navGroups}
      user={{ name: user.name, role: tenantRoleLabel[membership.role] }}
    >
      <div className="anim-page grid gap-6">
        <PageHeader
          breadcrumbs={[
            { label: tenant.name },
            { label: "Conductores", href: `${basePath}/drivers` },
            { label: driver.name },
            { label: "Horario" },
          ]}
          description={`Gestiona el horario laboral y las excepciones de disponibilidad de ${driver.name}.`}
          meta={
            <StatusBadge
              label={driver.status === "AVAILABLE" ? "Disponible" : driver.status}
              tone={driver.status === "AVAILABLE" ? "success" : "warning"}
            />
          }
          title={`Horario — ${driver.name}`}
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-border bg-surface-sunken/50 p-4 text-center">
            <p className="text-2xl font-bold text-foreground">{schedules.filter((s) => s.isActive).length}</p>
            <p className="text-sm text-muted-foreground">Días activos</p>
          </div>
          <div className="rounded-lg border border-border bg-surface-sunken/50 p-4 text-center">
            <p className="text-2xl font-bold text-foreground">{exceptions.length}</p>
            <p className="text-sm text-muted-foreground">Excepciones registradas</p>
          </div>
          <div className="rounded-lg border border-border bg-surface-sunken/50 p-4 text-center">
            <p className="text-2xl font-bold text-foreground">{todayTrips}</p>
            <p className="text-sm text-muted-foreground">Viajes activos hoy</p>
          </div>
        </div>

        <Card>
          <CardHeader
            description="Define los días y horarios laborales del conductor."
            icon={<Clock />}
            title="Horario semanal"
          />
          <ServerForm action={saveDriverScheduleAction.bind(null, tenantSlug)} className="mt-4" resetOnSuccess={false}>
            <input name="driverId" type="hidden" value={driver.id} />

            <div className="grid gap-3">
              {WEEK_DAYS.map((day) => {
                const existing = scheduleMap.get(day);
                return (
                  <div
                    className="grid items-center gap-3 rounded-lg border border-border bg-surface-sunken/50 p-3 sm:grid-cols-[140px_1fr_1fr_1fr_1fr_auto]"
                    key={day}
                  >
                    <span className="font-medium text-foreground">{DAY_LABELS[day]}</span>
                    <Field
                      defaultValue={existing?.startTimeLocal ?? "08:00"}
                      label="Inicio"
                      name={`${day}_start`}
                      required={false}
                      type="time"
                    />
                    <Field
                      defaultValue={existing?.endTimeLocal ?? "17:00"}
                      label="Fin"
                      name={`${day}_end`}
                      required={false}
                      type="time"
                    />
                    <Field
                      defaultValue={existing?.breakStartLocal ?? ""}
                      label="Descanso desde"
                      name={`${day}_breakStart`}
                      required={false}
                      type="time"
                    />
                    <Field
                      defaultValue={existing?.breakEndLocal ?? ""}
                      label="Descanso hasta"
                      name={`${day}_breakEnd`}
                      required={false}
                      type="time"
                    />
                    <label className="flex items-center gap-2 text-sm text-muted-foreground">
                      <input
                        defaultChecked={existing?.isActive ?? true}
                        name={`${day}_active`}
                        type="checkbox"
                        value="true"
                      />
                      Activo
                    </label>
                  </div>
                );
              })}
            </div>

            <p className="mt-3 text-xs text-muted-foreground">
              Un fin anterior al inicio es un turno que cruza medianoche.
            </p>

            <div className="mt-4 flex justify-end">
              <SubmitButton>Guardar horario</SubmitButton>
            </div>
          </ServerForm>
        </Card>

        <Card>
          <CardHeader
            description="Registra días libres, vacaciones, incapacidades o turnos extra."
            icon={<Calendar />}
            title="Excepciones de disponibilidad"
          />

          <Collapsible icon={<Plus />} summary="Agregar excepción">
            <ServerForm action={addAvailabilityExceptionAction.bind(null, tenantSlug)} className="grid gap-3 sm:grid-cols-2">
              <input name="driverId" type="hidden" value={driver.id} />
              <Field label="Fecha" name="date" type="date" />
              <SelectField label="Tipo" name="type">
                <option value="DAY_OFF">Día libre</option>
                <option value="VACATION">Vacaciones</option>
                <option value="SICK_LEAVE">Incapacidad</option>
                <option value="EXTRA_SHIFT">Turno extra</option>
                <option value="CUSTOM_UNAVAILABLE">No disponible</option>
              </SelectField>
              <Field label="Hora inicio" name="startTimeLocal" required={false} type="time" />
              <Field label="Hora fin" name="endTimeLocal" required={false} type="time" />
              <div className="sm:col-span-2">
                <TextArea label="Razón" name="reason" required={false} rows={2} />
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <SubmitButton>Agregar excepción</SubmitButton>
              </div>
            </ServerForm>
          </Collapsible>

          <div className="mt-4">
            {exceptions.length > 0 ? (
              <DataTable caption="Excepciones de disponibilidad">
                <TableHead>
                  <tr>
                    <TableHeaderCell>Fecha</TableHeaderCell>
                    <TableHeaderCell>Tipo</TableHeaderCell>
                    <TableHeaderCell>Horario</TableHeaderCell>
                    <TableHeaderCell>Razón</TableHeaderCell>
                    <TableHeaderCell>Acción</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {exceptions.map((exc) => (
                    <TableRow key={exc.id}>
                      <TableCell className="tabular-nums">
                        {exc.date.toISOString().slice(0, 10)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          label={EXCEPTION_TYPE_LABELS[exc.type] ?? exc.type}
                          tone={exc.type === "EXTRA_SHIFT" ? "success" : "warning"}
                        />
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {exc.startTimeLocal && exc.endTimeLocal
                          ? `${exc.startTimeLocal} - ${exc.endTimeLocal}`
                          : "Todo el día"}
                      </TableCell>
                      <TableCell>{exc.reason ?? "—"}</TableCell>
                      <TableCell>
                        <ActionForm action={deleteAvailabilityExceptionAction}>
                          <input name="tenantSlug" type="hidden" value={tenantSlug} />
                          <input name="exceptionId" type="hidden" value={exc.id} />
                          <ConfirmSubmit
                            confirmLabel="Sí, eliminar"
                            label="Eliminar"
                            message="¿Eliminar esta excepción de agenda? No se puede recuperar."
                            size="sm"
                          />
                        </ActionForm>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </DataTable>
            ) : (
              <EmptyState
                compact
                description="No hay excepciones registradas para este conductor."
                icon={<Calendar />}
                title="Sin excepciones"
              />
            )}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
