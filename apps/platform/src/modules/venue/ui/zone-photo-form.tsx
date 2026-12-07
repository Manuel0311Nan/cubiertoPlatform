"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { floorSettings as t } from "@/i18n/es-plano";
import { ACCEPTED_IMAGE_TYPES } from "@/modules/media/domain/image";
import { shrinkImage } from "@/modules/media/ui/shrink-image";
import { SubmitButton } from "@/ui/forms/submit-button";
import { PHOTO_MAX_SIDE } from "../domain/floor";
import { uploadZonePhotoAction } from "../floor-actions";

/**
 * RES-21: subir la foto de una zona. El navegador la reduce y pasa una HEIC a JPEG antes de enviarla
 * (`shrinkImage`); sin JavaScript se envía tal cual y el servidor dice si pesa demasiado.
 */
export function ZonePhotoForm({ zoneId, hasPhoto }: { zoneId: string; hasPhoto: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setPreparing(true);
    try {
      const shrunk = await shrinkImage(file, PHOTO_MAX_SIDE);
      const transfer = new DataTransfer();
      transfer.items.add(shrunk);
      // Solo si el campo sigue teniendo la misma foto (se puede haber elegido otra entretanto).
      if (inputRef.current === input && input.files?.[0] === file) input.files = transfer.files;
    } finally {
      setPreparing(false);
    }
  }

  return (
    <form action={uploadZonePhotoAction} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={zoneId} />
      <div className="flex flex-col gap-1">
        <label htmlFor={`photo-${zoneId}`} className="text-sm font-[650]">
          {t.photoLabel}
        </label>
        <input
          ref={inputRef}
          id={`photo-${zoneId}`}
          name="photo"
          type="file"
          required
          accept={[...ACCEPTED_IMAGE_TYPES, "image/heic", "image/heif"].join(",")}
          onChange={onChange}
          className="input max-w-[20rem] py-2"
        />
      </div>
      {preparing ? (
        <p role="status" className="text-sm">
          {t.photoPreparing}
        </p>
      ) : (
        <SubmitButton className="btn btn-primary min-h-11" pendingLabel={t.photoUploading}>
          {hasPhoto ? t.photoChange : t.photoUpload}
        </SubmitButton>
      )}
    </form>
  );
}
