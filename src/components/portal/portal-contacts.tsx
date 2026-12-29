import { Contact } from "lucide-react";
import { Card, CardHeader, Collapsible, ConfirmSubmit, Field, ServerForm, SubmitButton } from "@/components/ui";
import { createPortalContactAction, deletePortalContactAction, updatePortalContactAction } from "@/lib/server/portal-contact-actions";

type ContactRow = { id: string; name: string; email: string; phone: string | null };

function ContactFields({ contact }: { contact?: ContactRow }) {
  return (
    <div className="grid items-start gap-3">
      <Field defaultValue={contact?.name} label="Nombre de la persona" name="name" />
      <Field defaultValue={contact?.email} inputMode="email" label="Correo" name="email" type="email" />
      <Field defaultValue={contact?.phone ?? ""} inputMode="tel" label="Teléfono" name="phone" required={false} />
    </div>
  );
}

/** Los contactos de la cuenta del cliente. Sin `canManage` la lista es de solo lectura. */
export function PortalContacts({ tenantSlug, contacts, canManage }: { tenantSlug: string; contacts: ContactRow[]; canManage: boolean }) {
  return (
    <Card className="scroll-mt-20" data-testid="portal-contacts" id="contactos">
      <CardHeader
        description="Personas de su empresa a quienes su transportista puede llamar o escribir. No les da acceso al portal."
        icon={<Contact />}
        title="Sus contactos"
      />
      {contacts.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Todavía no hay contactos registrados.</p>
      ) : (
        <ul className="mt-4 grid gap-3">
          {contacts.map((contact) => (
            <li className="rounded-lg border border-border p-3" data-testid={`portal-contact-${contact.id}`} key={contact.id}>
              <p className="break-words font-semibold text-foreground">{contact.name}</p>
              <p className="break-all text-sm text-muted-foreground">
                {contact.email}
                {contact.phone ? ` · ${contact.phone}` : ""}
              </p>
              {canManage ? (
                <div className="mt-2 grid gap-2">
                  <Collapsible summary={`Editar a ${contact.name}`}>
                    <ServerForm action={updatePortalContactAction.bind(null, tenantSlug, contact.id)} className="grid gap-3" resetOnSuccess={false}>
                      <ContactFields contact={contact} />
                      <div>
                        <SubmitButton variant="secondary">Guardar contacto</SubmitButton>
                      </div>
                    </ServerForm>
                  </Collapsible>
                  <ServerForm action={deletePortalContactAction.bind(null, tenantSlug, contact.id)}>
                    <ConfirmSubmit
                      confirmLabel="Sí, eliminar"
                      label="Eliminar contacto"
                      message={`¿Eliminar a ${contact.name} de sus contactos?`}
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
        <Collapsible className="mt-4" summary="Agregar contacto">
          <ServerForm action={createPortalContactAction.bind(null, tenantSlug)} className="grid gap-3">
            <ContactFields />
            <div>
              <SubmitButton variant="secondary">Agregar</SubmitButton>
            </div>
          </ServerForm>
        </Collapsible>
      ) : null}
    </Card>
  );
}
