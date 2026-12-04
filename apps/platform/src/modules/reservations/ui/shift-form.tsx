"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { es } from "@/i18n/es";
import { Alert, FieldError, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { useUserInvalidAria } from "@/ui/forms/use-user-invalid-aria";
import { saveShiftAction, type ShiftFormState, type ShiftFormValues } from "../actions";
import { SLOT_INTERVALS, slotTimes, type ShiftFormField } from "../domain/shifts";

const t = es.reservationSettings.shifts;
const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

function formatDate(date: string) {
  return new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** RES-11: alta o edición de un turno, con las horas que saldrán (vista previa antes de guardar). */
export function ShiftForm({ shift }: { shift: ({ id: string; name: string } & ShiftFormValues) | null }) {
  const prefix = shift ? `shift-${shift.id}` : "shift-new";
  const initial: ShiftFormValues = shift ?? {
    name: "",
    daysOfWeek: [],
    firstSeating: "",
    lastSeating: "",
    slotIntervalMinutes: "15",
    maxCoversPerSlot: "",
    maxConcurrentCovers: "",
    validFrom: "",
    validTo: "",
  };
  const [state, formAction] = useActionState<ShiftFormState, FormData>(saveShiftAction, { status: "idle", values: initial, key: 0 });
  const formRef = useRef<HTMLFormElement>(null);
  const announcerRef = useRef<HTMLDivElement>(null);
  useUserInvalidAria(formRef, announcerRef);

  const v = state.values;
  const [times, setTimes] = useState({ first: v.firstSeating, last: v.lastSeating, interval: Number(v.slotIntervalMinutes) || 15 });
  useEffect(() => setTimes({ first: state.values.firstSeating, last: state.values.lastSeating, interval: Number(state.values.slotIntervalMinutes) || 15 }), [state]);
  useEffect(() => {
    if (state.status === "invalid") formRef.current?.querySelector<HTMLElement>('[data-server-invalid="true"]')?.focus();
  }, [state]);

  const preview = slotTimes({ firstSeating: times.first, lastSeating: times.last, slotIntervalMinutes: times.interval });
  const invalid = (field: ShiftFormField) => state.status === "invalid" && state.fields.includes(field);
  const id = (name: string) => `${prefix}-${name}`;
  const field = (name: Exclude<ShiftFormField, "daysOfWeek">) => ({
    id: id(name),
    name,
    defaultValue: v[name],
    "aria-invalid": invalid(name) ? ("true" as const) : ("false" as const),
    "data-error": id(`${name}-error`),
    "data-server-invalid": invalid(name) ? "true" : undefined,
    className: "input",
  });
  const titleId = id("title");

  return (
    <form key={state.key} ref={formRef} action={formAction} aria-labelledby={titleId} className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-4 md:p-5">
      <h3 id={titleId} className="text-[1.125rem] font-[750] tracking-[-0.01em]">
        {shift ? t.editTitle(shift.name) : t.newTitle}
      </h3>
      {shift ? <input type="hidden" name="id" value={shift.id} /> : null}
      {state.status === "invalid" ? <Alert>{es.settings.formError}</Alert> : null}
      {state.status === "error" ? <Alert>{state.code === "TOO_MANY_SHIFTS" ? t.tooMany : t.notFound}</Alert> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={id("name")} className="text-sm font-[650]">
          {t.name}
          <span aria-hidden="true"> *</span>
        </label>
        <input {...field("name")} type="text" required maxLength={40} autoComplete="off" aria-describedby={id("name-hint")} className="input max-w-[20rem]" />
        <FieldError id={id("name-error")}>{t.nameError}</FieldError>
        <p id={id("name-hint")} className="text-[0.8125rem] text-mute">
          {t.nameHint}
        </p>
      </div>

      <fieldset className="flex flex-col gap-1.5" aria-describedby={invalid("daysOfWeek") ? id("days-error") : undefined}>
        <legend className="mb-1.5 text-sm font-[650]">
          {t.days}
          <span aria-hidden="true"> *</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {DAYS.map((day) => (
            <label key={day} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border-2 border-mute px-3 has-[:checked]:border-bottle has-[:checked]:bg-bottle has-[:checked]:text-bottle-ink">
              <input type="checkbox" name="daysOfWeek" value={day} defaultChecked={v.daysOfWeek.includes(String(day))} className="size-4 accent-[var(--bottle)]" />
              <span>{t.weekdays[day]}</span>
            </label>
          ))}
        </div>
        {invalid("daysOfWeek") ? (
          <p id={id("days-error")} className="text-sm text-tomato-ink">
            {t.daysError}
          </p>
        ) : null}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("firstSeating")} className="text-sm font-[650]">
            {t.firstSeating}
            <span aria-hidden="true"> *</span>
          </label>
          <input {...field("firstSeating")} type="time" required step={300} onChange={(e) => setTimes((s) => ({ ...s, first: e.target.value }))} />
          <FieldError id={id("firstSeating-error")}>{t.timeError}</FieldError>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("lastSeating")} className="text-sm font-[650]">
            {t.lastSeating}
            <span aria-hidden="true"> *</span>
          </label>
          <input {...field("lastSeating")} type="time" required step={300} onChange={(e) => setTimes((s) => ({ ...s, last: e.target.value }))} />
          <FieldError id={id("lastSeating-error")}>{invalid("lastSeating") ? t.lastError : t.timeError}</FieldError>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("slotIntervalMinutes")} className="text-sm font-[650]">
            {t.interval}
          </label>
          <select {...field("slotIntervalMinutes")} onChange={(e) => setTimes((s) => ({ ...s, interval: Number(e.target.value) }))}>
            {SLOT_INTERVALS.map((min) => (
              <option key={min} value={min}>
                {t.intervalOption(min)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p role="status" className="text-sm text-mute">
        {t.preview(preview.length, preview.join(", "))}
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("maxCoversPerSlot")} className="text-sm font-[650]">
            {t.maxCoversPerSlot}
            <span aria-hidden="true"> *</span>
          </label>
          <input {...field("maxCoversPerSlot")} type="number" inputMode="numeric" required min={1} max={500} aria-describedby={id("maxCoversPerSlot-hint")} className="input w-[8rem]" />
          <FieldError id={id("maxCoversPerSlot-error")}>{t.numberError}</FieldError>
          <p id={id("maxCoversPerSlot-hint")} className="text-[0.8125rem] text-mute">
            {t.maxCoversPerSlotHint}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("maxConcurrentCovers")} className="text-sm font-[650]">
            {t.maxConcurrentCovers}
            <span aria-hidden="true"> *</span>
          </label>
          <input {...field("maxConcurrentCovers")} type="number" inputMode="numeric" required min={1} max={2000} aria-describedby={id("maxConcurrentCovers-hint")} className="input w-[8rem]" />
          <FieldError id={id("maxConcurrentCovers-error")}>{invalid("maxConcurrentCovers") ? t.concurrentError : t.numberError}</FieldError>
          <p id={id("maxConcurrentCovers-hint")} className="text-[0.8125rem] text-mute">
            {t.maxConcurrentCoversHint}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("validFrom")} className="text-sm font-[650]">
            {t.validFrom}
          </label>
          <input {...field("validFrom")} type="date" aria-describedby={id("valid-hint")} className="input w-[11rem]" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id("validTo")} className="text-sm font-[650]">
            {t.validTo}
          </label>
          <input {...field("validTo")} type="date" aria-describedby={id("valid-hint")} className="input w-[11rem]" />
          <FieldError id={id("validTo-error")}>{t.validError}</FieldError>
        </div>
      </div>
      <p id={id("valid-hint")} className="-mt-2 text-[0.8125rem] text-mute">
        {t.validHint}
      </p>

      {state.status === "saved" && state.overCapacity.length > 0 ? (
        <div role="alert" className="flex flex-col gap-1 rounded-xl border-2 border-saffron bg-[#fdf6e7] p-3 text-sm">
          <p className="font-[700]">{t.overCapacityTitle}</p>
          <ul className="list-disc pl-5">
            {state.overCapacity.map((r) => (
              <li key={r.code}>{t.overCapacityItem(formatDate(r.date), r.time, r.partySize, r.code)}</li>
            ))}
          </ul>
          <p>{t.overCapacityBody}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <SubmitButton className="btn btn-primary" pendingLabel={t.saving}>
          {shift ? t.save : t.create}
        </SubmitButton>
        <Saved show={state.status === "saved"}>{state.status === "saved" && state.created ? t.created : t.saved}</Saved>
      </div>
      <div ref={announcerRef} aria-live="polite" className="sr-only" />
    </form>
  );
}
