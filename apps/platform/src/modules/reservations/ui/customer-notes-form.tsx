"use client";

import { useActionState } from "react";
import { customers as t } from "@/i18n/es-sala";
import { Alert, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { MAX_CUSTOMER_NOTES } from "../domain/customers";
import { customerNotesAction, type CustomerNotesState } from "../staff-actions";

/** RES-13: notas internas de la ficha. */
export function CustomerNotesForm({ id, notes }: { id: string; notes: string | null }) {
  const [state, formAction] = useActionState<CustomerNotesState, FormData>(customerNotesAction, { status: "idle" });
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <label htmlFor="customer-notes" className="text-sm font-[650]">
        {t.notes}
      </label>
      <textarea id="customer-notes" name="notes" rows={4} maxLength={MAX_CUSTOMER_NOTES} defaultValue={notes ?? ""} aria-describedby="customer-notes-hint" className="input py-3" />
      <p id="customer-notes-hint" className="text-[0.8125rem] text-mute">
        {t.notesHint}
      </p>
      {state.status === "invalid" ? <Alert>{t.notesError}</Alert> : null}
      <div className="flex items-center gap-3">
        <SubmitButton className="btn self-start" pendingLabel={t.saving}>
          {t.saveNotes}
        </SubmitButton>
        <Saved show={state.status === "saved"}>{t.saved}</Saved>
      </div>
    </form>
  );
}
