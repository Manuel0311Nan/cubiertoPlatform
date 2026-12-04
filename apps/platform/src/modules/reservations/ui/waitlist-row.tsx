"use client";

import { useActionState } from "react";
import { reservationsDay } from "@/i18n/es-sala";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { confirmWaitlistAction, reservationActionAction, type RowActionState, type WaitlistActionState } from "../staff-actions";

const t = reservationsDay.waitlist;

/**
 * RES-10: convertir una entrada de la lista de espera en reserva confirmada a una hora (la que
 * pidió u otra) o descartarla. Si ya no cabe, horas libres cerca y, para el OWNER, forzar.
 */
export function WaitlistActions({ id, name, time, times }: { id: string; name: string; time: string; times: string[] }) {
  const [state, confirmAction] = useActionState<WaitlistActionState, FormData>(confirmWaitlistAction, { status: "idle" });
  const [discardState, discardAction] = useActionState<RowActionState, FormData>(reservationActionAction, { status: "idle" });
  const options = times.includes(time) ? times : [time, ...times];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <form action={confirmAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={id} />
          <div className="flex flex-col gap-1">
            <label htmlFor={`wait-${id}`} className="text-sm font-[650]">
              <span aria-hidden="true">{t.time}</span>
              <span className="sr-only">{t.timeLabel(name)}</span>
            </label>
            <select id={`wait-${id}`} name="time" defaultValue={state.status === "slot_full" ? state.time : time} className="input w-[7rem]">
              {options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <SubmitButton className="btn btn-primary min-h-11 px-3.5 text-sm" pendingLabel={t.confirming}>
            {t.confirm}
          </SubmitButton>
          {state.status === "slot_full" && state.canForce ? (
            <button type="submit" name="force" value="1" className="btn min-h-11 border-tomato px-3.5 text-sm text-tomato-ink">
              {t.force}
            </button>
          ) : null}
        </form>
        <form action={discardAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="action" value="cancel" />
          <SubmitButton className="btn min-h-11 px-3.5 text-sm" pendingLabel={reservationsDay.actions.working} aria-label={t.discardLabel(name)}>
            {t.discard}
          </SubmitButton>
        </form>
      </div>
      {state.status === "slot_full" ? (
        <Alert>
          {t.full(state.time)} {state.alternatives.length ? `${t.alternatives} ${state.alternatives.join(", ")}.` : t.noAlternatives}
        </Alert>
      ) : null}
      {state.status === "error" ? <Alert>{t.errors[state.code]}</Alert> : null}
      {discardState.status === "error" ? <Alert>{reservationsDay.actions.error}</Alert> : null}
    </div>
  );
}
