import { Field, SelectField, TextArea } from "@/components/ui";
import { eventDay } from "@/lib/datetime";
import { containerOperationLabel, containerSizeLabel, containerTypeLabel } from "@/lib/ui/containers";
import { getDb } from "@/lib/server/db";
import type { Container } from "@/generated/prisma";

/** Clientes y viajes entre los que se puede elegir. El tenantId llega de la sesión, nunca del navegador. */
export async function getContainerLinkOptions(tenantId: string, current?: Pick<Container, "customerAccountId" | "tripId">) {
  const db = getDb();
  const tripSelect = { id: true, reference: true, origin: true, destination: true } as const;
  const [customers, trips, currentTrip] = await Promise.all([
    db.customerAccount.findMany({
      where: { tenantId, OR: [{ active: true }, ...(current?.customerAccountId ? [{ id: current.customerAccountId }] : [])] },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.trip.findMany({ where: { tenantId }, select: tripSelect, orderBy: { scheduledAt: "desc" }, take: 100 }),
    current?.tripId ? db.trip.findFirst({ where: { id: current.tripId, tenantId }, select: tripSelect }) : null,
  ]);
  return { customers, trips, currentTrip };
}

/** Datos del registro de un contenedor, iguales al crearlo y al corregirlo. */
export function ContainerFields({
  container,
  options,
}: {
  container?: Container;
  options: Awaited<ReturnType<typeof getContainerLinkOptions>>;
}) {
  const listId = container ? "container-trips-edit" : "container-trips-new";
  return (
    <>
      <Field defaultValue={container?.reference} label="Referencia" maxLength={80} name="reference" placeholder="EMPRESA-CT-0001" required />
      <SelectField defaultValue={container?.operationType} label="Operación" name="operationType">
        {Object.entries(containerOperationLabel).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </SelectField>
      <SelectField defaultValue={container?.size ?? "S40"} label="Tamaño" name="size">
        {Object.entries(containerSizeLabel).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </SelectField>
      <SelectField defaultValue={container?.type} label="Tipo" name="type">
        {Object.entries(containerTypeLabel).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </SelectField>
      <SelectField allowEmpty defaultValue={container?.customerAccountId ?? ""} label="Cliente" name="customerAccountId" placeholder="Sin cliente">
        {options.customers.map((customer) => (
          <option key={customer.id} value={customer.id}>{customer.name}</option>
        ))}
      </SelectField>
      <Field
        defaultValue={options.currentTrip?.reference ?? ""}
        help="Opcional. Escriba o elija la referencia."
        label="Viaje"
        list={listId}
        maxLength={40}
        name="tripReference"
        required={false}
      />
      <datalist id={listId}>
        {options.trips.map((trip) => (
          <option key={trip.id} value={trip.reference}>{`${trip.origin} → ${trip.destination}`}</option>
        ))}
      </datalist>
      <Field defaultValue={container?.containerNumber ?? ""} label="Número de contenedor" maxLength={20} name="containerNumber" placeholder="MSCU1234567" required={false} />
      <Field defaultValue={container?.shippingLine ?? ""} label="Naviera" maxLength={80} name="shippingLine" placeholder="MSC" required={false} />
      <Field defaultValue={container?.terminal ?? ""} label="Terminal" maxLength={80} name="terminal" placeholder="MIT" required={false} />
      <Field defaultValue={container?.booking ?? ""} label="Booking" maxLength={80} name="booking" required={false} />
      <Field defaultValue={container?.billOfLading ?? ""} label="BL (conocimiento de embarque)" maxLength={80} name="billOfLading" required={false} />
      <Field defaultValue={container?.sealNumber ?? ""} label="Sello" maxLength={40} name="sealNumber" required={false} />
      <Field
        defaultValue={container?.returnDeadline ? eventDay(container.returnDeadline) : ""}
        label="Fecha límite de devolución"
        name="returnDeadline"
        required={false}
        type="date"
      />
      <div className="sm:col-span-2">
        <TextArea defaultValue={container?.notes ?? ""} label="Observaciones" maxLength={1000} name="notes" />
      </div>
    </>
  );
}
