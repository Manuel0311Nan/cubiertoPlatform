"use client";

import { useActionState, useEffect, useRef } from "react";
import { es } from "@/i18n/es";
import { Alert, FieldError, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { useUserInvalidAria } from "@/ui/forms/use-user-invalid-aria";
import { saveRulesAction, type RulesFormState, type RulesFormValues } from "../actions";
import type { RulesFormField } from "../domain/settings";

const t = es.reservationSettings.rules;

/** RES-11: reglas de reserva del local. */
export function RulesForm({ initial }: { initial: RulesFormValues }) {
  const [state, formAction] = useActionState<RulesFormState, FormData>(saveRulesAction, { status: "idle", values: initial });
  const formRef = useRef<HTMLFormElement>(null);
  const announcerRef = useRef<HTMLDivElement>(null);
  useUserInvalidAria(formRef, announcerRef);
  useEffect(() => {
    if (state.status === "invalid") formRef.current?.querySelector<HTMLElement>('[data-server-invalid="true"]')?.focus();
  }, [state]);

  const v = state.values;
  const invalid = (f: RulesFormField) => state.status === "invalid" && state.fields.includes(f);
  const number = (name: RulesFormField, props: { min: number; max: number; step?: number; inputMode?: "numeric" | "decimal" }) => ({
    id: `rules-${name}`,
    name,
    type: "number" as const,
    required: true,
    min: props.min,
    max: props.max,
    step: props.step ?? 1,
    inputMode: props.inputMode ?? ("numeric" as const),
    defaultValue: v[name],
    "aria-invalid": invalid(name) ? ("true" as const) : ("false" as const),
    "data-error": `rules-${name}-error`,
    "data-server-invalid": invalid(name) ? "true" : undefined,
    className: "input w-[8rem]",
  });
  const label = (name: RulesFormField, text: string) => (
    <label htmlFor={`rules-${name}`} className="text-sm font-[650]">
      {text}
    </label>
  );
  const error = (name: RulesFormField, text: string = t.numberError) => <FieldError id={`rules-${name}-error`}>{text}</FieldError>;

  return (
    <form ref={formRef} action={formAction} aria-label={t.title} className="flex flex-col gap-5">
      {state.status === "invalid" ? <Alert>{es.settings.formError}</Alert> : null}

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-[650]">{t.autoConfirm}</legend>
        <label className="check">
          <input type="radio" name="autoConfirm" value="on" defaultChecked={v.autoConfirm !== "off"} />
          <span>{t.autoConfirmOn}</span>
        </label>
        <label className="check">
          <input type="radio" name="autoConfirm" value="off" defaultChecked={v.autoConfirm === "off"} />
          <span>{t.autoConfirmOff}</span>
        </label>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          {label("minAdvanceHours", t.minAdvanceHours)}
          <input {...number("minAdvanceHours", { min: 0, max: 72, step: 0.5, inputMode: "decimal" })} aria-describedby="rules-minAdvance-hint" />
          {error("minAdvanceHours")}
          <p id="rules-minAdvance-hint" className="text-[0.8125rem] text-mute">
            {t.minAdvanceHint}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          {label("maxAdvanceDays", t.maxAdvanceDays)}
          <input {...number("maxAdvanceDays", { min: 1, max: 365 })} />
          {error("maxAdvanceDays")}
        </div>
        <div className="flex flex-col gap-1.5">
          {label("maxOnlinePartySize", t.maxOnlinePartySize)}
          <input {...number("maxOnlinePartySize", { min: 1, max: 30 })} aria-describedby="rules-maxParty-hint" />
          {error("maxOnlinePartySize")}
          <p id="rules-maxParty-hint" className="text-[0.8125rem] text-mute">
            {t.maxOnlinePartySizeHint}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          {label("cancellationCutoffHours", t.cancellationCutoffHours)}
          <input {...number("cancellationCutoffHours", { min: 0, max: 72, step: 0.5, inputMode: "decimal" })} />
          {error("cancellationCutoffHours")}
        </div>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-[650]">{t.durationTitle}</legend>
        <p className="-mt-1 text-[0.8125rem] text-mute">{t.durationHint}</p>
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex flex-col gap-1.5">
            {label("smallUpTo", `${t.smallGroup}: ${t.upTo.toLowerCase()}`)}
            <input {...number("smallUpTo", { min: 1, max: 20 })} />
            {error("smallUpTo")}
          </div>
          <div className="flex flex-col gap-1.5">
            {label("smallMinutes", t.minutes)}
            <input {...number("smallMinutes", { min: 30, max: 360, step: 15 })} />
            {error("smallMinutes")}
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex flex-col gap-1.5">
            {label("mediumUpTo", `${t.mediumGroup}: ${t.upTo.toLowerCase()}`)}
            <input {...number("mediumUpTo", { min: 2, max: 40 })} />
            {error("mediumUpTo", invalid("mediumUpTo") ? t.mediumError : t.numberError)}
          </div>
          <div className="flex flex-col gap-1.5">
            {label("mediumMinutes", t.minutes)}
            <input {...number("mediumMinutes", { min: 30, max: 360, step: 15 })} />
            {error("mediumMinutes")}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          {label("largeMinutes", `${t.largeGroup}: ${t.minutes.toLowerCase()}`)}
          <input {...number("largeMinutes", { min: 30, max: 480, step: 15 })} />
          {error("largeMinutes")}
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="rules-policyText" className="text-sm font-[650]">
          {t.policyText}
        </label>
        <input id="rules-policyText" name="policyText" type="text" maxLength={200} defaultValue={v.policyText} aria-describedby="rules-policy-hint" className="input" />
        <p id="rules-policy-hint" className="text-[0.8125rem] text-mute">
          {t.policyHint}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving}>
          {t.save}
        </SubmitButton>
        <Saved show={state.status === "saved"}>{t.saved}</Saved>
      </div>
      <div ref={announcerRef} aria-live="polite" className="sr-only" />
    </form>
  );
}
