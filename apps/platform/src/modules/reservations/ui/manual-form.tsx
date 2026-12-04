"use client";

import { useActionState, useEffect, useRef } from "react";
import { reservationsDay } from "@/i18n/es-sala";
import { Alert, FieldError, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { useUserInvalidAria } from "@/ui/forms/use-user-invalid-aria";
import { emptyManualValues, MANUAL_SOURCES, type ManualBookingField } from "../domain/staff";
import { manualReservationAction, type ManualFormState } from "../staff-actions";

const t = reservationsDay.manual;

/** RES-09: reserva que apunta el personal (teléfono o WhatsApp). Funciona sin JavaScript. */
export function ManualReservationForm({ date, today }: { date: string; today: string }) {
  const [state, formAction] = useActionState<ManualFormState, FormData>(manualReservationAction, { status: "idle", values: emptyManualValues(date), key: 0 });
  const formRef = useRef<HTMLFormElement>(null);
  const announcerRef = useRef<HTMLDivElement>(null);
  useUserInvalidAria(formRef, announcerRef);

  useEffect(() => {
    if (state.status === "invalid") formRef.current?.querySelector<HTMLElement>('[data-server-invalid="true"]')?.focus();
  }, [state]);

  const v = state.values;
  const invalid = (f: ManualBookingField) => state.status === "invalid" && state.fields.includes(f);
  const field = (name: ManualBookingField) => ({
    id: `manual-${name}`,
    name,
    defaultValue: v[name],
    "aria-invalid": invalid(name) ? ("true" as const) : ("false" as const),
    "data-error": `manual-${name}-error`,
    "data-server-invalid": invalid(name) ? "true" : undefined,
    className: "input",
  });
  const label = (name: ManualBookingField, text: string, required = true) => (
    <label htmlFor={`manual-${name}`} className="text-sm font-[650]">
      {text}
      {required ? <span aria-hidden="true"> *</span> : null}
    </label>
  );

  return (
    <form key={state.key} ref={formRef} action={formAction} aria-labelledby="manual-title" className="flex flex-col gap-4">
      <h2 id="manual-title" className="text-[1.25rem] font-[750]">
        {t.title}
      </h2>
      <p className="text-mute">{t.intro}</p>
      {state.status === "invalid" ? <Alert>{t.formError}</Alert> : null}
      {state.status === "error" ? <Alert>{t.unavailable}</Alert> : null}

      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1.5">
          {label("date", t.date)}
          <input {...field("date")} type="date" required min={today} className="input w-[11rem]" />
          <FieldError id="manual-date-error">{t.errors.date}</FieldError>
        </div>
        <div className="flex flex-col gap-1.5">
          {label("time", t.time)}
          <input {...field("time")} type="time" required step={900} aria-describedby="manual-time-hint" className="input w-[8rem]" />
          <FieldError id="manual-time-error">{t.errors.time}</FieldError>
          <p id="manual-time-hint" className="text-[0.8125rem] text-mute">
            {t.timeHint}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          {label("partySize", t.partySize)}
          <input {...field("partySize")} type="number" required min={1} max={99} inputMode="numeric" className="input w-[6rem]" />
          <FieldError id="manual-partySize-error">{t.errors.partySize}</FieldError>
        </div>
      </div>

      {state.status === "slot_full" ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border-2 border-tomato bg-tomato-soft p-3">
          <p className="font-[650] text-tomato-ink">{state.alternatives.length ? t.full : t.fullNone}</p>
          {state.alternatives.length ? (
            <ul className="flex flex-wrap gap-2">
              {state.alternatives.map((alt) => (
                <li key={alt}>
                  <button type="submit" name="pickTime" value={alt} formNoValidate className="btn min-h-11 bg-white px-4">
                    {t.pickAlternative(alt)}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {state.canForce ? (
            <div className="flex flex-col gap-2 border-t border-tomato/40 pt-3">
              <p className="font-[650]">{t.forceTitle}</p>
              <p className="text-sm">{t.forceBody}</p>
              <button type="submit" name="force" value="1" className="btn min-h-11 self-start border-tomato bg-white px-4 text-tomato-ink">
                {t.force}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        {label("name", t.name)}
        <input {...field("name")} type="text" required minLength={2} maxLength={80} autoComplete="off" />
        <FieldError id="manual-name-error">{t.errors.name}</FieldError>
      </div>
      <div className="flex flex-col gap-1.5">
        {label("phone", t.phone)}
        <input {...field("phone")} type="tel" required maxLength={20} autoComplete="off" inputMode="tel" />
        <FieldError id="manual-phone-error">{t.errors.phone}</FieldError>
      </div>
      <div className="flex flex-col gap-1.5">
        {label("email", t.email, false)}
        <input {...field("email")} type="email" maxLength={254} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="manual-email-hint" />
        <FieldError id="manual-email-error">{t.errors.email}</FieldError>
        <p id="manual-email-hint" className="text-[0.8125rem] text-mute">
          {t.emailHint}
        </p>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-[650]">{t.source}</legend>
        <div className="flex flex-wrap gap-x-5">
          {MANUAL_SOURCES.map((source) => (
            <label key={source} className="check">
              <input type="radio" name="source" value={source} defaultChecked={(v.source || "PHONE") === source} />
              <span>{t.sources[source]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        {label("notes", t.notes, false)}
        <textarea id="manual-notes" name="notes" rows={2} maxLength={500} defaultValue={v.notes} className="input py-3" />
      </div>

      <div className="flex flex-col gap-2">
        <SubmitButton className="btn btn-primary self-start" pendingLabel={t.submitting}>
          {t.submit}
        </SubmitButton>
        <Saved show={state.status === "saved"}>{state.status === "saved" ? t.saved(state.code) : ""}</Saved>
      </div>
      <div ref={announcerRef} aria-live="polite" className="sr-only" />
    </form>
  );
}
