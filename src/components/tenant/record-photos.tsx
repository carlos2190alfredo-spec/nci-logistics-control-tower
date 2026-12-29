import { Camera } from "lucide-react";
import { RecordPhotoForm } from "@/components/tenant/record-photo-form";
import { Card, CardHeader } from "@/components/ui";
import { MAX_PHOTOS_PER_RECORD, photoDisplayName, photoKindLabel, type PhotoRecordType } from "@/lib/domain/record-photos";
import type { listRecordPhotos } from "@/lib/server/record-photo-data";
import { formatDay } from "@/lib/utils";

/** Fotos de un contenedor o carga: lista con enlace y, para quien gestiona, la subida. */
export function RecordPhotos({
  tenantSlug,
  type,
  recordId,
  photos,
  canUpload,
}: {
  tenantSlug: string;
  type: PhotoRecordType;
  recordId: string;
  photos: Awaited<ReturnType<typeof listRecordPhotos>>;
  canUpload: boolean;
}) {
  const base = `/api/t/${encodeURIComponent(tenantSlug)}/${type === "container" ? "containers" : "hazmat"}/${recordId}/photos`;
  return (
    <Card data-testid="record-photos">
      <CardHeader
        description={type === "container" ? "EIR, albarán y otras fotos del contenedor. El cliente no las ve." : "Hoja de seguridad y otras fotos de la carga. El cliente no las ve."}
        icon={<Camera />}
        title="Fotos"
      />
      {photos.length ? (
        <ul className="mt-4 grid gap-2">
          {photos.map((photo) => (
            <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3 text-sm" key={photo.id}>
              <span className="min-w-0 break-words">
                <span className="font-medium text-foreground">{photoKindLabel(photo.filename)}</span>
                <span className="block text-xs text-muted-foreground">
                  {photoDisplayName(photo.filename)} · {formatDay(photo.createdAt)}
                </span>
              </span>
              {photo.status === "AVAILABLE" ? (
                <a
                  aria-label={`Ver ${photoKindLabel(photo.filename)}: ${photoDisplayName(photo.filename)}`}
                  className="text-sm font-semibold text-primary hover:underline"
                  href={`${base}/${photo.id}`}
                  rel="noreferrer"
                  target="_blank"
                >
                  Ver foto
                </a>
              ) : (
                <span className="text-xs text-muted-foreground">En revisión de seguridad</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Todavía no hay fotos.</p>
      )}
      {canUpload ? (
        <div className="mt-4 border-t border-border pt-4">
          {photos.length >= MAX_PHOTOS_PER_RECORD ? (
            <p className="text-sm text-muted-foreground">Ya hay {MAX_PHOTOS_PER_RECORD} fotos, que es el máximo.</p>
          ) : (
            <RecordPhotoForm recordId={recordId} tenantSlug={tenantSlug} type={type} />
          )}
        </div>
      ) : null}
    </Card>
  );
}
