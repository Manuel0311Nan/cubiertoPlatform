"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { es } from "@/i18n/es";
import { ErrorIcon } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { saveSectionAction, type SectionFormState, type SectionFormValues } from "../actions";
import { LIMITS } from "../domain/menu";

const t = es.menu.sectionForm;

/** MENU-02: añadir una sección a la carta o cambiar su nombre y su nota. */
export function SectionForm({ menuId, sectionId, initial, cancelHref }: { menuId: string; sectionId: string | null; initial: SectionFormValues; cancelHref: string | null }) {
  const [state, formAction] = useActionState<SectionFormState, FormData>(saveSectionAction, { status: "idle", values: initial });
  const invalid = (field: "name" | "description") => state.status === "invalid" && state.fields.includes(field);
  const formRef = useRef<HTMLFormElement>(null);
  const prefix = sectionId ? `section-${sectionId}` : "section-new";

  useEffect(() => {
    if (state.status === "invalid") formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  return (
    <form ref={formRef} action={formAction} aria-labelledby={`${prefix}-title`} className="flex flex-col gap-4">
      <h2 id={`${prefix}-title`} className="text-[1.375rem] leading-tight font-[750] tracking-[-0.02em]">
        {sectionId ? t.editTitle(initial.name) : t.newTitle}
      </h2>
      <input type="hidden" name="menuId" value={menuId} />
      {sectionId ? <input type="hidden" name="id" value={sectionId} /> : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${prefix}-name`} className="text-sm font-[650]">
          {t.name}
          <span aria-hidden="true"> *</span>
        </label>
        <input
          id={`${prefix}-name`}
          name="name"
          type="text"
          required
          maxLength={LIMITS.sectionName}
          defaultValue={state.values.name}
          autoComplete="off"
          aria-invalid={invalid("name") ? "true" : "false"}
          aria-describedby={`${prefix}-name-hint`}
          className="input"
        />
        {invalid("name") ? (
          <p className="flex items-start gap-1.5 text-sm leading-snug text-tomato-ink">
            <ErrorIcon />
            <span>{t.nameError}</span>
          </p>
        ) : null}
        <p id={`${prefix}-name-hint`} className="text-[0.8125rem] text-mute">
          {t.nameHint}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${prefix}-description`} className="text-sm font-[650]">
          {t.description}
        </label>
        <input
          id={`${prefix}-description`}
          name="description"
          type="text"
          maxLength={LIMITS.sectionDescription}
          defaultValue={state.values.description}
          autoComplete="off"
          aria-describedby={`${prefix}-description-hint`}
          className="input"
        />
        <p id={`${prefix}-description-hint`} className="text-[0.8125rem] text-mute">
          {t.descriptionHint}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving}>
          {sectionId ? t.save : t.create}
        </SubmitButton>
        {cancelHref ? (
          <Link href={cancelHref} className="link px-2 py-2.5">
            {t.cancel}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
