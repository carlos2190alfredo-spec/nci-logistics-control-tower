"use client";

import { prepareEvidenceFile } from "@/components/offline/photo-compress";
import { SubmitButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ServerForm } from "@/components/ui/server-form";
import { actionError, type ActionResult } from "@/lib/server/action-result";
import { uploadCompliancePhotoAction } from "@/lib/server/compliance-actions";

/** Foto de un documento de cumplimiento. Se reduce en el navegador antes de enviarla, como las demás fotos. */
export function CompliancePhotoForm({ tenantSlug, documentId, hasPhoto }: { tenantSlug: string; documentId: string; hasPhoto: boolean }) {
  async function upload(previous: ActionResult, formData: FormData) {
    const file = formData.get("photo");
    if (file instanceof File && file.size > 0 && file.type.startsWith("image/")) {
      try {
        formData.set("photo", await prepareEvidenceFile(file));
      } catch (error) {
        return actionError(error instanceof Error ? error.message : "No se pudo preparar la foto.");
      }
    }
    return uploadCompliancePhotoAction(tenantSlug, previous, formData);
  }

  return (
    <ServerForm action={upload} className="grid gap-2.5">
      <input name="documentId" type="hidden" value={documentId} />
      <Field
        accept="image/jpeg,image/png,image/webp"
        help="Licencia, póliza o permiso, fotografiado. Los PDF no se admiten. Un documento ya verificado vuelve a Pendiente."
        label={hasPhoto ? "Reemplazar la foto del documento" : "Foto del documento"}
        name="photo"
        type="file"
      />
      <SubmitButton variant="secondary">Adjuntar foto</SubmitButton>
    </ServerForm>
  );
}
