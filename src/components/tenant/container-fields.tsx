import { Field, SelectField, TextArea } from "@/components/ui";
import { eventDay } from "@/lib/datetime";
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
        defaultValue={container?.grossWeightKg ? String(container.grossWeightKg) : ""}
        help="Opcional. Sirve para avisar si supera la capacidad de la unidad asignada."
        inputMode="numeric"
        label="Peso bruto (kg)"
        name="grossWeightKg"
        required={false}
      />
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
