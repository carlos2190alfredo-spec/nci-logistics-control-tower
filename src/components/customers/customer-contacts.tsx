import { Contact } from "lucide-react";
import { Card, CardHeader, Collapsible, ConfirmSubmit, Field, ServerForm, SubmitButton } from "@/components/ui";
import {
  createCustomerContactAction,
  deleteCustomerContactAction,
  updateCustomerContactAction,
} from "@/lib/server/customer-contact-actions";

type ContactRow = { id: string; name: string; email: string; phone: string | null };

function ContactFields({ contact }: { contact?: ContactRow }) {
  return (
    <div className="grid items-start gap-3 sm:grid-cols-3">
      <Field defaultValue={contact?.name} label="Nombre" name="name" />
      <Field defaultValue={contact?.email} inputMode="email" label="Correo" name="email" type="email" />
      <Field defaultValue={contact?.phone ?? ""} inputMode="tel" label="Teléfono" name="phone" required={false} />
    </div>
  );
}

/** Personas de contacto del cliente. Sin `canManage` la lista es de solo lectura. */
export function CustomerContacts({
  tenantSlug,
  customerId,
  contacts,
  canManage,
}: {
  tenantSlug: string;
  customerId: string;
  contacts: ContactRow[];
  canManage: boolean;
}) {
  return (
    <Card data-testid="customer-contacts">
      <CardHeader
        description="Personas a quien llamar o escribir. No les da acceso al portal ni reciben correos del sistema."
        icon={<Contact />}
        title="Otros contactos"
      />
      {contacts.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Todavía no hay contactos registrados.</p>
      ) : (
        <ul className="mt-4 grid gap-3">
          {contacts.map((contact) => (
            <li className="rounded-lg border border-border p-3" data-testid={`contact-row-${contact.id}`} key={contact.id}>
              <p className="font-semibold text-foreground">{contact.name}</p>
              <p className="text-sm break-all text-muted-foreground">
                {contact.email}
                {contact.phone ? ` · ${contact.phone}` : ""}
              </p>
              {canManage ? (
                <div className="mt-2 grid gap-2">
                  <Collapsible summary={`Editar a ${contact.name}`}>
                    <ServerForm
                      action={updateCustomerContactAction.bind(null, tenantSlug, contact.id)}
                      className="grid gap-3"
                      resetOnSuccess={false}
                    >
                      <ContactFields contact={contact} />
                      <div>
                        <SubmitButton variant="secondary">Guardar contacto</SubmitButton>
                      </div>
                    </ServerForm>
                  </Collapsible>
                  <ServerForm action={deleteCustomerContactAction.bind(null, tenantSlug, contact.id)}>
                    <ConfirmSubmit
                      confirmLabel="Sí, eliminar"
                      label="Eliminar contacto"
                      message={`¿Eliminar a ${contact.name} de los contactos?`}
                      size="sm"
                      variant="danger"
                    />
                  </ServerForm>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <div className="mt-5 border-t border-border pt-4">
          <p className="mb-3 text-sm font-semibold text-foreground">Agregar un contacto</p>
          <ServerForm action={createCustomerContactAction.bind(null, tenantSlug, customerId)} className="grid gap-3">
            <ContactFields />
            <div>
              <SubmitButton>Agregar contacto</SubmitButton>
            </div>
          </ServerForm>
        </div>
      ) : null}
    </Card>
  );
}
