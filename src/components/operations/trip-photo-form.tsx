"use client";

import { prepareEvidenceFile } from "@/components/offline/photo-compress";
import { SubmitButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ServerForm } from "@/components/ui/server-form";
import { actionError, type ActionResult } from "@/lib/server/action-result";
import { uploadTripPhotoAction } from "@/lib/server/trip-photo-actions";

/** Adjuntar una foto al viaje. La foto se reduce en el navegador antes de enviarla, como la del conductor. */
export function TripPhotoForm({ tenantSlug, tripId }: { tenantSlug: string; tripId: string }) {
  async function upload(previous: ActionResult, formData: FormData) {
    const file = formData.get("photo");
    if (file instanceof File && file.size > 0 && file.type.startsWith("image/")) {
      try {
        formData.set("photo", await prepareEvidenceFile(file));
      } catch (error) {
        return actionError(error instanceof Error ? error.message : "No se pudo preparar la foto.");
      }
    }
    return uploadTripPhotoAction(tenantSlug, previous, formData);
  }

  return (
    <ServerForm action={upload} className="grid gap-2.5">
      <input name="tripId" type="hidden" value={tripId} />
      <Field accept="image/jpeg,image/png,image/webp" help="Albarán, BL u otro documento, fotografiado. Los PDF no se admiten." label="Foto" name="photo" type="file" />
      <SubmitButton variant="secondary">Adjuntar foto</SubmitButton>
    </ServerForm>
  );
}
