"use client";

import Link from "next/link";
import { useActionState, useRef, useState, type ChangeEvent } from "react";
import { es } from "@/i18n/es";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { startMenuImportAction, type ImportFormState } from "../actions";
import { MENU_PATH } from "../domain/menu";

const t = es.menu.import;

/** Lado largo de una foto antes de subirla: se lee bien y pesa unos cientos de kB (MENU-11). */
const MAX_SIDE = 2000;
const JPEG_QUALITY = 0.82;

/**
 * Reduce una foto en el navegador (createImageBitmap respeta la orientación de la cámara). Si el
 * navegador no puede abrirla (p. ej. HEIC fuera de Safari), se sube tal cual y el servidor lo dice.
 */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.type !== "image/heic" && file.type !== "image/heif" && file.size < 1_000_000) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  }
}

/**
 * MENU-11: subir fotos o un PDF de la carta. Sin JavaScript el formulario sube los archivos tal
 * cual; con él, las fotos se reducen antes (el total no puede pasar de 4 MB).
 */
export function ImportForm() {
  const [state, formAction] = useActionState<ImportFormState, FormData>(startMenuImportAction, { status: "idle" });
  const [preparing, setPreparing] = useState(false);
  const [ready, setReady] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const error = state.status === "error" ? t.errors[state.code] : null;

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    setReady(null);
    if (files.length === 0) return;
    setPreparing(true);
    try {
      const shrunk = await Promise.all(files.map(shrink));
      const transfer = new DataTransfer();
      for (const file of shrunk) transfer.items.add(file);
      // Solo si el campo sigue teniendo lo mismo (el dueño puede haber elegido otra cosa entretanto).
      if (inputRef.current === input && input.files?.length === files.length) input.files = transfer.files;
      setReady(shrunk.length);
    } finally {
      setPreparing(false);
    }
  }

  return (
    <form action={formAction} aria-labelledby="import-title" className="flex flex-col gap-5">
      <h2 id="import-title" className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
        {t.title}
      </h2>
      <p className="max-w-[60ch]">{t.intro}</p>
      {error ? <Alert>{error}</Alert> : null}
      <div className="flex flex-col gap-1">
        <label htmlFor="import-files" className="font-[650]">
          {t.filesLabel}
        </label>
        <input
          ref={inputRef}
          id="import-files"
          name="files"
          type="file"
          multiple
          required
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.pdf"
          aria-describedby="import-files-hint import-privacy"
          aria-invalid={error ? "true" : "false"}
          onChange={onChange}
          className="min-h-12 rounded-xl border border-line bg-white p-2 text-base file:me-3 file:min-h-10 file:rounded-full file:border-0 file:bg-[#e6efe9] file:px-4 file:font-[650] file:text-bottle"
        />
        <p id="import-files-hint" className="text-[0.8125rem] text-mute">
          {t.filesHint}
        </p>
        <p id="import-privacy" className="text-[0.8125rem] text-mute">
          {t.privacy}
        </p>
        <p role="status" className="min-h-5 text-sm">
          {preparing ? t.preparing : ready !== null ? t.prepared(ready) : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {preparing ? (
          <button type="submit" className="btn btn-primary" disabled>
            {t.preparing}
          </button>
        ) : (
          <SubmitButton className="btn btn-primary" pendingLabel={t.submitting}>
            {t.submit}
          </SubmitButton>
        )}
        <Link href={MENU_PATH} className="link px-2 py-2.5">
          {t.cancel}
        </Link>
      </div>
    </form>
  );
}
