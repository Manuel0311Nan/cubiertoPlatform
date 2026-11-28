"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { es } from "@/i18n/es";
import { Alert, ErrorIcon } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { saveMenuAction, type MenuFormState } from "../actions";
import { LIMITS, MENU_TYPES, type MenuFormValues } from "../domain/menu";

const t = es.menu.menuForm;
const days = es.menu.days;

function GroupError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm leading-snug text-tomato-ink">
      <ErrorIcon />
      <span>{children}</span>
    </p>
  );
}

/** MENU-02 y MENU-06: crear una carta o cambiar sus ajustes (tipo, precio del menú y horario). */
export function MenuForm({ menuId, initial, cancelHref }: { menuId: string | null; initial: MenuFormValues; cancelHref: string }) {
  const [state, formAction] = useActionState<MenuFormState, FormData>(saveMenuAction, { status: "idle", values: initial });
  const v = state.values;
  const errors = state.status === "invalid" ? state.errors : {};
  const [type, setType] = useState(v.type);
  const [schedule, setSchedule] = useState(v.schedule);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status !== "invalid") return;
    setType(state.values.type);
    setSchedule(state.values.schedule);
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }, [state]);

  const titleId = "menu-form-title";

  return (
    <form ref={formRef} action={formAction} aria-labelledby={titleId} className="flex flex-col gap-5">
      <h2 id={titleId} className="text-[1.375rem] leading-tight font-[750] tracking-[-0.02em]">
        {menuId ? t.editTitle : t.newTitle}
      </h2>
      {menuId ? <input type="hidden" name="id" value={menuId} /> : null}
      {state.status === "invalid" ? <Alert>{es.settings.formError}</Alert> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="menu-name" className="text-sm font-[650]">
          {t.name}
          <span aria-hidden="true"> *</span>
        </label>
        <input
          id="menu-name"
          name="name"
          type="text"
          required
          maxLength={LIMITS.menuName}
          defaultValue={v.name}
          autoComplete="off"
          aria-invalid={errors.name ? "true" : "false"}
          aria-describedby={errors.name ? "menu-name-error menu-name-hint" : "menu-name-hint"}
          className="input"
        />
        {errors.name ? <GroupError id="menu-name-error">{t.nameError}</GroupError> : null}
        <p id="menu-name-hint" className="text-[0.8125rem] text-mute">
          {t.nameHint}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="menu-description" className="text-sm font-[650]">
          {t.description}
        </label>
        <input id="menu-description" name="description" type="text" maxLength={LIMITS.menuDescription} defaultValue={v.description} autoComplete="off" aria-describedby="menu-description-hint" className="input" />
        <p id="menu-description-hint" className="text-[0.8125rem] text-mute">
          {t.descriptionHint}
        </p>
      </div>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-[650]">{t.type}</legend>
        {MENU_TYPES.map((key) => (
          <label key={key} className="check">
            <input type="radio" name="type" value={key} checked={type === key} onChange={() => setType(key)} />
            <span>
              <b className="font-[650]">{es.menu.types[key].name}</b>
              <span className="block text-sm text-mute">{es.menu.types[key].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {type === "SET_MENU" ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="menu-setPrice" className="text-sm font-[650]">
            {t.setPrice}
            <span aria-hidden="true"> *</span>
          </label>
          <div className="flex items-center gap-2">
            <input
              id="menu-setPrice"
              name="setPrice"
              type="text"
              inputMode="decimal"
              required
              defaultValue={v.setPrice}
              placeholder="0,00"
              autoComplete="off"
              aria-invalid={errors.setPrice ? "true" : "false"}
              aria-describedby={errors.setPrice ? "menu-setPrice-error menu-setPrice-hint" : "menu-setPrice-hint"}
              className="input w-[8.5rem] text-right tabular-nums"
            />
            <span aria-hidden="true" className="font-[650]">
              €
            </span>
          </div>
          {errors.setPrice ? <GroupError id="menu-setPrice-error">{t.setPriceError}</GroupError> : null}
          <p id="menu-setPrice-hint" className="text-[0.8125rem] text-mute">
            {t.setPriceHint}
          </p>
        </div>
      ) : null}

      <fieldset className="flex flex-col gap-1" aria-describedby="menu-schedule-hint">
        <legend className="mb-1 text-sm font-[650]">{t.schedule}</legend>
        <label className="check">
          <input type="radio" name="schedule" value="always" checked={schedule === "always"} onChange={() => setSchedule("always")} />
          <span>{t.always}</span>
        </label>
        <label className="check">
          <input type="radio" name="schedule" value="windows" checked={schedule === "windows"} onChange={() => setSchedule("windows")} />
          <span>{t.onlySome}</span>
        </label>
        <p id="menu-schedule-hint" className="text-[0.8125rem] text-mute">
          {t.scheduleHint}
        </p>
      </fieldset>

      {schedule === "windows" ? (
        <div className="flex flex-col gap-3">
          {errors.windows ? (
            <GroupError id="menu-windows-error">{errors.windows === "REQUIRED" ? t.windowsRequired : t.windowsError}</GroupError>
          ) : null}
          {v.windows.map((window, index) => {
            const bad = errors.windowRows?.includes(index) ?? false;
            return (
              <fieldset key={index} className={`flex flex-col gap-2 rounded-xl border p-3 ${bad ? "border-2 border-tomato" : "border-line"}`} aria-invalid={bad ? "true" : "false"} tabIndex={bad ? -1 : undefined}>
                <legend className="px-1 text-sm font-[650]">{t.window(index + 1)}</legend>
                <div role="group" aria-label={t.days} className="flex flex-wrap gap-1">
                  {days.short.map((short, d) => (
                    <label key={short} className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-line px-2 has-[:checked]:border-bottle has-[:checked]:bg-[#e6efe9]">
                      <input type="checkbox" name={`w${index}_days`} value={String(d + 1)} defaultChecked={window.days.includes(String(d + 1))} className="size-4 accent-[var(--bottle)]" />
                      <abbr title={days.long[d]} className="font-[650] no-underline">
                        {short}
                      </abbr>
                      <span className="sr-only">{days.long[d]}</span>
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1 text-sm font-[650]">
                    {t.from}
                    <input type="time" name={`w${index}_from`} defaultValue={window.from} className="input w-[9.5rem]" />
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-[650]">
                    {t.to}
                    <input type="time" name={`w${index}_to`} defaultValue={window.to} className="input w-[9.5rem]" />
                  </label>
                </div>
              </fieldset>
            );
          })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving}>
          {menuId ? t.save : t.create}
        </SubmitButton>
        <Link href={cancelHref} className="link px-2 py-2.5">
          {t.cancel}
        </Link>
      </div>
    </form>
  );
}
