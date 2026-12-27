import { Field, SelectField } from "@/components/ui";
import type { CustomerTripOptions } from "@/lib/server/customer-trip-link";

/** Cliente y viaje de un registro. `listId` distingue las sugerencias cuando hay dos formularios en la página. */
export function CustomerTripFields({
  customerAccountId,
  options,
  listId,
}: {
  customerAccountId?: string | null;
  options: CustomerTripOptions;
  listId: string;
}) {
  return (
    <>
      <SelectField allowEmpty defaultValue={customerAccountId ?? ""} label="Cliente" name="customerAccountId" placeholder="Sin cliente">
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
    </>
  );
}
