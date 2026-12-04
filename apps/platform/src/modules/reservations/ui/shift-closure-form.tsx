"use client";

import { useActionState } from "react";
import { es } from "@/i18n/es";
import { Alert, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { addShiftClosureAction, type ShiftClosureFormState } from "../actions";

const c = es.reservationSettings.closures;

/** RES-11: cerrar un solo turno un día concreto. */
export function ShiftClosureForm({ today, shifts }: { today: string; shifts: { id: string; name: string }[] }) {
  const [state, formAction] = useActionState<ShiftClosureFormState, FormData>(addShiftClosureAction, { status: "idle", key: 0 });
  const values = state.status === "invalid" ? state.values : { date: "", shiftId: shifts[0]?.id ?? "", reason: "" };

  return (
    <form key={state.key} action={formAction} aria-label={c.add} className="flex flex-col gap-4">
      {state.status === "invalid" ? <Alert>{c.errors[state.code] ?? es.settings.formError}</Alert> : null}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="shift-closure-date" className="text-sm font-[650]">
            {c.date}
            <span aria-hidden="true"> *</span>
          </label>
          <input id="shift-closure-date" name="date" type="date" required min={today} defaultValue={values.date} className="input w-[11rem]" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="shift-closure-shift" className="text-sm font-[650]">
            {c.shift}
            <span aria-hidden="true"> *</span>
          </label>
          <select id="shift-closure-shift" name="shiftId" required defaultValue={values.shiftId} className="input w-[12rem]">
            {shifts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-[14rem] flex-1 flex-col gap-1.5">
          <label htmlFor="shift-closure-reason" className="text-sm font-[650]">
            {c.reason}
          </label>
          <input id="shift-closure-reason" name="reason" type="text" maxLength={80} autoComplete="off" defaultValue={values.reason} className="input" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <SubmitButton className="btn" pendingLabel={c.adding}>
          {c.add}
        </SubmitButton>
        <Saved show={state.status === "added"}>{c.added}</Saved>
      </div>
    </form>
  );
}
