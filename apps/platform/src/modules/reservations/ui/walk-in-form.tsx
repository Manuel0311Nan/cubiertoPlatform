"use client";

import { useActionState } from "react";
import { reservationsDay } from "@/i18n/es-sala";
import { Alert, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { walkInAction, type WalkInFormState } from "../staff-actions";

const t = reservationsDay.walkIn;

/** RES-09 · walk-in: personas y, si se quiere, nombre. Queda sentado al momento. */
export function WalkInForm() {
  const [state, formAction] = useActionState<WalkInFormState, FormData>(walkInAction, { status: "idle", key: 0 });
  return (
    <form key={state.key} action={formAction} aria-labelledby="walkin-title" className="flex flex-col gap-4">
      <h2 id="walkin-title" className="text-[1.25rem] font-[750]">
        {t.title}
      </h2>
      <p className="text-mute">{t.intro}</p>
      {state.status === "error" ? <Alert>{state.code === "NO_SHIFT" ? t.noShift : t.invalid}</Alert> : null}
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="walkin-people" className="text-sm font-[650]">
            {t.partySize}
            <span aria-hidden="true"> *</span>
          </label>
          <input id="walkin-people" name="partySize" type="number" required min={1} max={99} inputMode="numeric" defaultValue={2} className="input w-[6rem]" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="walkin-name" className="text-sm font-[650]">
            {t.name}
          </label>
          <input id="walkin-name" name="name" type="text" maxLength={80} autoComplete="off" className="input w-[14rem]" />
        </div>
        <SubmitButton className="btn btn-primary" pendingLabel={t.submitting}>
          {t.submit}
        </SubmitButton>
      </div>
      <Saved show={state.status === "saved"}>{t.saved}</Saved>
    </form>
  );
}
