import { Field, SelectField, TextArea } from "@/components/ui";
import { eventDay, toTenantLocalInput } from "@/lib/datetime";
import { containerOperationLabel, containerSizeLabel, containerTypeLabel } from "@/lib/ui/containers";
import { CustomerTripFields } from "@/components/tenant/customer-trip-fields";
import type { CustomerTripOptions } from "@/lib/server/customer-trip-link";
import type { Container } from "@/generated/prisma";

/** Datos del registro de un contenedor, iguales al crearlo y al corregirlo. */
export function ContainerFields({
  container,
  options,
}: {
  container?: Container;
  options: CustomerTripOptions;
}) {
  const hasDetails = Boolean(
    container &&
      [
        container.appointmentAt,
        container.weightKg,
        container.tareKg,
        container.grossWeightKg,
        container.vgmKg,
        container.temperatureC,
        container.consignee,
        container.customsAgent,
        container.customsOffice,
        container.customsRegime,
      ].some((value) => value !== null),
  );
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
      <CustomerTripFields
        customerAccountId={container?.customerAccountId}
        listId={container ? "container-trips-edit" : "container-trips-new"}
        options={options}
      />
      <Field defaultValue={container?.containerNumber ?? ""} label="Número de contenedor" maxLength={20} name="containerNumber" placeholder="MSCU1234567" required={false} />
      <Field defaultValue={container?.shippingLine ?? ""} label="Naviera" maxLength={80} name="shippingLine" placeholder="MSC" required={false} />
      <Field defaultValue={container?.terminal ?? ""} label="Terminal" maxLength={80} name="terminal" placeholder="MIT" required={false} />
      <Field defaultValue={container?.booking ?? ""} label="Booking" maxLength={80} name="booking" required={false} />
      <Field defaultValue={container?.billOfLading ?? ""} label="BL (conocimiento de embarque)" maxLength={80} name="billOfLading" required={false} />
      <Field defaultValue={container?.sealNumber ?? ""} label="Sello" maxLength={40} name="sealNumber" required={false} />
      <Field
        defaultValue={container?.pickupDeadline ? eventDay(container.pickupDeadline) : ""}
        label="Fecha límite de retiro"
        name="pickupDeadline"
        required={false}
        type="date"
      />
      <Field
        defaultValue={container?.returnDeadline ? eventDay(container.returnDeadline) : ""}
        label="Fecha límite de devolución"
        name="returnDeadline"
        required={false}
        type="date"
      />
      <details className="rounded-lg border border-border p-3 sm:col-span-2" open={hasDetails}>
        <summary className="cursor-pointer py-1 text-sm font-semibold text-foreground">Cita, pesos, consignatario y aduana</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field
            defaultValue={container?.appointmentAt ? toTenantLocalInput(container.appointmentAt) : ""}
            label="Cita en terminal"
            name="appointmentAt"
            required={false}
            type="datetime-local"
          />
          <Field defaultValue={container?.temperatureC?.toString() ?? ""} inputMode="decimal" label="Temperatura (°C)" name="temperatureC" required={false} />
          <Field defaultValue={container?.weightKg?.toString() ?? ""} inputMode="numeric" label="Peso de la carga (kg)" name="weightKg" required={false} />
          <Field defaultValue={container?.tareKg?.toString() ?? ""} inputMode="numeric" label="Tara (kg)" name="tareKg" required={false} />
          <Field defaultValue={container?.grossWeightKg?.toString() ?? ""} help="Si supera la capacidad de la unidad asignada, se avisa." inputMode="numeric" label="Peso bruto (kg)" name="grossWeightKg" required={false} />
          <Field defaultValue={container?.vgmKg?.toString() ?? ""} help="Masa bruta verificada." inputMode="numeric" label="VGM (kg)" name="vgmKg" required={false} />
          <Field defaultValue={container?.consignee ?? ""} label="Consignatario" maxLength={160} name="consignee" required={false} />
          <Field defaultValue={container?.customsAgent ?? ""} label="Agente de aduanas" maxLength={120} name="customsAgent" required={false} />
          <Field defaultValue={container?.customsOffice ?? ""} label="Oficina de aduanas" maxLength={120} name="customsOffice" required={false} />
          <Field defaultValue={container?.customsRegime ?? ""} label="Régimen aduanero" maxLength={80} name="customsRegime" required={false} />
        </div>
      </details>
      <div className="sm:col-span-2">
        <TextArea defaultValue={container?.notes ?? ""} label="Observaciones" maxLength={1000} name="notes" />
      </div>
    </>
  );
}
