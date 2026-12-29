import { Container, MapPin, Phone } from "lucide-react";
import { ContainerFieldset } from "@/components/portal/container-fieldset";
import { Field, SelectField, ServerForm, SubmitButton, TextArea } from "@/components/ui";
import type { FormAction } from "@/components/ui/form-submit";

export type PortalRequestValues = Partial<
  Record<
    | "serviceTypeId"
    | "origin"
    | "destination"
    | "requestedDate"
    | "priority"
    | "containerNumber"
    | "containerSize"
    | "containerType"
    | "shippingLine"
    | "terminal"
    | "sealNumber"
    | "loadStatus"
    | "emptyReturnRequired"
    | "bookingReference"
    | "contactName"
    | "contactPhone"
    | "customerNotes",
    string
  >
>;

const fieldsetStyle = "grid gap-3.5 rounded-lg border border-border p-4";
const legendStyle = "flex items-center gap-1.5 px-1 text-sm font-bold text-foreground";

/** Formulario de una solicitud de transporte del portal: sirve para crearla y para seguir un borrador. */
export function PortalRequestForm({
  action,
  serviceTypes,
  values = {},
  submitLabel,
  draftLabel,
  resetOnSuccess = true,
  testId,
}: {
  action: FormAction;
  serviceTypes: { id: string; name: string; requiresContainerData: boolean }[];
  values?: PortalRequestValues;
  submitLabel: string;
  draftLabel: string;
  resetOnSuccess?: boolean;
  testId?: string;
}) {
  return (
    <ServerForm action={action} className="mt-4 grid gap-5" resetOnSuccess={resetOnSuccess} testId={testId}>
      <fieldset className={fieldsetStyle}>
        <legend className={legendStyle}>
          <MapPin aria-hidden className="size-4 text-primary" />
          Ruta y programación
        </legend>
        <SelectField defaultValue={values.serviceTypeId} label="Tipo de servicio" name="serviceTypeId">
          {serviceTypes.map((type) => (
            <option data-container={type.requiresContainerData || undefined} key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </SelectField>
        <Field defaultValue={values.origin} label="Origen" name="origin" placeholder="Terminal, puerto o dirección de recogida" />
        <Field defaultValue={values.destination} label="Destino" name="destination" placeholder="Terminal, puerto o dirección de entrega" />
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field defaultValue={values.requestedDate} label="Fecha requerida" name="requestedDate" type="datetime-local" />
          <SelectField defaultValue={values.priority} label="Prioridad" name="priority">
            <option value="NORMAL">Normal</option>
            <option value="URGENT">Urgente</option>
          </SelectField>
        </div>
      </fieldset>

      <ContainerFieldset className={fieldsetStyle}>
        <legend className={legendStyle}>
          <Container aria-hidden className="size-4 text-primary" />
          Datos del contenedor
        </legend>
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field defaultValue={values.containerNumber} label="Número de contenedor" name="containerNumber" placeholder="Ej.: MSCU1234567" />
          <Field defaultValue={values.containerSize} label="Tamaño" name="containerSize" placeholder="Ej.: 40HC" />
          <Field defaultValue={values.containerType} label="Tipo de contenedor" name="containerType" placeholder="Ej.: Dry" />
          <Field defaultValue={values.shippingLine} label="Naviera" name="shippingLine" placeholder="Nombre de la naviera" />
          <Field defaultValue={values.terminal} label="Terminal" name="terminal" placeholder="Ej.: MIT" />
          <Field defaultValue={values.sealNumber} label="Número de sello" name="sealNumber" placeholder="Número del sello" />
          <SelectField defaultValue={values.loadStatus} label="Estado de carga" name="loadStatus">
            <option value="LOADED">Cargado</option>
            <option value="EMPTY">Vacío</option>
          </SelectField>
          <SelectField defaultValue={values.emptyReturnRequired} label="Retorno de vacío" name="emptyReturnRequired">
            <option value="YES">Sí</option>
            <option value="NO">No</option>
          </SelectField>
        </div>
        <Field
          defaultValue={values.bookingReference}
          help="Referencia de booking de su naviera o interna."
          label="Booking o referencia"
          name="bookingReference"
          placeholder="Ej.: BKG123456"
        />
      </ContainerFieldset>

      <fieldset className={fieldsetStyle}>
        <legend className={legendStyle}>
          <Phone aria-hidden className="size-4 text-primary" />
          Contacto e instrucciones
        </legend>
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field defaultValue={values.contactName} label="Contacto" name="contactName" placeholder="Nombre de quien coordina" />
          <Field defaultValue={values.contactPhone} label="Teléfono de contacto" name="contactPhone" placeholder="Ej.: +507 6000 0000" />
        </div>
        <TextArea
          defaultValue={values.customerNotes}
          help="Estas instrucciones serán visibles para el equipo operativo."
          label="Instrucciones visibles"
          name="customerNotes"
        />
      </fieldset>

      {/* El primero es el que envía la tecla Intro. */}
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="intent" size="lg" value="REQUESTED">
          {submitLabel}
        </SubmitButton>
        <SubmitButton name="intent" size="lg" value="DRAFT" variant="secondary">
          {draftLabel}
        </SubmitButton>
      </div>
    </ServerForm>
  );
}
