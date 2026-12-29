"use client";

import { prepareEvidenceFile } from "@/components/offline/photo-compress";
import { SubmitButton } from "@/components/ui/button";
import { Field, SelectField } from "@/components/ui/field";
import { ServerForm } from "@/components/ui/server-form";
import { PHOTO_KINDS, type PhotoRecordType } from "@/lib/domain/record-photos";
import { actionError, type ActionResult } from "@/lib/server/action-result";
import { uploadContainerPhotoAction, uploadHazmatPhotoAction } from "@/lib/server/record-photo-actions";

/** Subida de una foto de contenedor o carga. Se reduce en el navegador antes de enviarla, como las demás fotos. */
export function RecordPhotoForm({ tenantSlug, type, recordId }: { tenantSlug: string; type: PhotoRecordType; recordId: string }) {
  async function upload(previous: ActionResult, formData: FormData) {
    const file = formData.get("photo");
    if (file instanceof File && file.size > 0 && file.type.startsWith("image/")) {
      try {
        formData.set("photo", await prepareEvidenceFile(file));
      } catch (error) {
        return actionError(error instanceof Error ? error.message : "No se pudo preparar la foto.");
      }
    }
    const action = type === "container" ? uploadContainerPhotoAction : uploadHazmatPhotoAction;
    return action(tenantSlug, previous, formData);
  }

  return (
    <ServerForm action={upload} className="grid gap-2.5 sm:grid-cols-2" testId="record-photo-form">
      <input name="recordId" type="hidden" value={recordId} />
      <SelectField label="Qué es" name="kind">
        {PHOTO_KINDS[type].map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <Field accept="image/jpeg,image/png,image/webp" help="Los PDF no se admiten: fotografíe la hoja." label="Foto" name="photo" type="file" />
      <div className="sm:col-span-2">
        <SubmitButton variant="secondary">Adjuntar foto</SubmitButton>
      </div>
    </ServerForm>
  );
}
