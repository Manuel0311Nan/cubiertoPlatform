"use client";

import { useActionState, useEffect, useRef } from "react";
import { publicReservations as t } from "@/i18n/es-reservas";
import { Alert, FieldError } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { useUserInvalidAria } from "@/ui/forms/use-user-invalid-aria";
import type { BookingFormState } from "../actions";
import type { BookingFormField } from "../domain/booking";

type BookAction = (state: BookingFormState, formData: FormData) => Promise<BookingFormState>;

interface Props {
  action: BookAction;
  venueName: string;
  date: string;
  time: string;
  partySize: number;
  embed: boolean;
  /** "4 personas, viernes 18, a las 14:00" */
  summary: string;
  changeHref: string;
  /** Dirección del paso 1 con el día y las personas: se le añade `&hora=…` (RES-02, "acaba de completarse"). */
  alternativesHref: string;
  policyText: string | null;
  /** Ruta del archivo .ics del local (`/r/<slug>/calendario`). */
  calendarPath: string;
  /** RES-10: apuntarse a la lista de espera de un turno, con las horas del turno para elegir la preferida. */
  waitlist?: { times: string[] };
  /** RES-19: el local pide la reseña al día siguiente; se avisa y se ofrece la casilla para no recibirlo. */
  reviewRequest: boolean;
  /** RES-20: el local ofrece el recordatorio por WhatsApp y le queda cupo este mes: casilla sin marcar. */
  whatsappReminder: boolean;
  /** PLT-10: información básica de protección de datos (primera capa) y enlace a la política del local. */
  privacy: { info: string; href: string };
}

/** RES-02 · paso 2 de 2 (M6): datos del comensal. Funciona también sin JavaScript. Con `waitlist`, apuntarse a la lista de espera (RES-10). */
export function BookingForm({ action, venueName, date, time, partySize, embed, summary, changeHref, alternativesHref, policyText, calendarPath, waitlist, reviewRequest, whatsappReminder, privacy }: Props) {
  const [state, formAction] = useActionState<BookingFormState, FormData>(action, { status: "idle", values: { name: "", phone: "", email: "", comment: "", marketing: false, reviewOptOut: false, whatsappOptIn: false } });
  const formRef = useRef<HTMLFormElement>(null);
  const announcerRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  useUserInvalidAria(formRef, announcerRef);

  useEffect(() => {
    if (state.status === "invalid") formRef.current?.querySelector<HTMLElement>('[data-server-invalid="true"]')?.focus();
    if (state.status === "done" || state.status === "waiting") resultRef.current?.focus();
  }, [state]);

  if (state.status === "waiting") {
    return (
      <div ref={resultRef} tabIndex={-1} className="flex flex-col gap-5 outline-none">
        <h2 className="text-[1.75rem] leading-tight font-[750] tracking-[-0.02em]">{t.waitlistDoneTitle(state.name)}</h2>
        <p>{t.waitlistDoneBody(state.time)}</p>
        <div className="flex flex-wrap gap-3">
          <a href={changeHref} className="btn">
            {t.newReservation}
          </a>
        </div>
      </div>
    );
  }

  if (state.status === "done") {
    const r = state.reservation;
    const day = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${r.date}T00:00:00Z`));
    const ics = `${calendarPath}?${new URLSearchParams({ inicio: r.startsAt, min: String(r.durationMinutes), p: String(r.partySize), c: r.code })}`;
    return (
      <div ref={resultRef} tabIndex={-1} className="flex flex-col gap-5 outline-none">
        <h2 className="text-[1.75rem] leading-tight font-[750] tracking-[-0.02em]">{r.status === "PENDING" ? t.pendingTitle(r.name) : t.confirmedTitle(r.name)}</h2>
        {r.status === "PENDING" ? <p>{t.pendingBody}</p> : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-2xl border border-[var(--carta-line)] bg-white p-4">
          <dt className="text-[var(--carta-mute)]">{t.dayLabel}</dt>
          <dd className="font-[650] first-letter:uppercase">{day}</dd>
          <dt className="text-[var(--carta-mute)]">{t.timeLabel}</dt>
          <dd className="font-[650]">{r.time}</dd>
          <dt className="text-[var(--carta-mute)]">{t.peopleLabel}</dt>
          <dd className="font-[650]">{r.partySize}</dd>
          <dt className="text-[var(--carta-mute)]">{t.codeLabel}</dt>
          <dd className="font-[650] tracking-[0.12em]">{r.code}</dd>
        </dl>
        <p>{t.emailSent(r.email)}</p>
        {state.values.whatsappOptIn && whatsappReminder ? <p>{t.whatsappReminderDone}</p> : null}
        {policyText ? <p className="text-[var(--carta-mute)]">{policyText}</p> : null}
        <div className="flex flex-wrap gap-3">
          <a href={ics} download={`reserva-${r.code}.ics`} className="btn">
            {t.addToCalendar}
          </a>
          <a href={changeHref} className="btn">
            {t.newReservation}
          </a>
        </div>
      </div>
    );
  }

  const v = state.values;
  const invalid = (f: BookingFormField) => state.status === "invalid" && state.fields.includes(f);
  const field = (name: "name" | "phone" | "email") => ({
    id: `book-${name}`,
    name,
    defaultValue: v[name],
    "aria-invalid": invalid(name) ? ("true" as const) : ("false" as const),
    "data-error": `book-${name}-error`,
    "data-server-invalid": invalid(name) ? "true" : undefined,
    className: "input",
  });

  return (
    <form ref={formRef} action={formAction} aria-labelledby="book-title" className="flex flex-col gap-5">
      <h2 id="book-title" className="sr-only">
        {waitlist ? t.waitlistStep : t.step2}
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--carta-chip)] px-4 py-3">
        <p className="font-[650] first-letter:uppercase">{summary}</p>
        <a href={changeHref} className="link">
          {t.change}
        </a>
      </div>

      {waitlist ? <p>{t.waitlistIntro}</p> : null}
      {state.status === "invalid" ? <Alert>{t.formError}</Alert> : null}
      {state.status === "slot_full" ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border-2 border-tomato bg-tomato-soft p-3">
          <p className="font-[650] text-tomato-ink">{state.alternatives.length ? t.slotFull : t.slotFullNone}</p>
          {state.alternatives.length ? (
            <ul className="flex flex-wrap gap-2">
              {state.alternatives.map((alt) => (
                <li key={alt}>
                  <a href={`${alternativesHref}&hora=${encodeURIComponent(alt)}`} className="btn min-h-11 bg-white px-4">
                    {alt}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {state.status === "error" ? (
        <Alert>
          {state.code === "PHONE_LIMIT"
            ? t.phoneLimit
            : state.code === "RATE_LIMITED"
              ? t.rateLimited
              : state.code === "ALREADY_WAITING"
                ? t.alreadyWaiting
              : state.code === "SLOT_UNAVAILABLE" || state.code === "LARGE_GROUP"
                ? t.slotUnavailable
                : t.error}
        </Alert>
      ) : null}

      <input type="hidden" name="date" value={date} />
      {waitlist ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="book-time" className="text-sm font-[650]">
            {t.waitlistTime}
          </label>
          <select id="book-time" name="time" defaultValue={time} className="input w-[8rem]">
            {waitlist.times.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name="time" value={time} />
      )}
      <input type="hidden" name="partySize" value={partySize} />
      {embed ? <input type="hidden" name="embed" value="1" /> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-name" className="text-sm font-[650]">
          {t.name}
          <span aria-hidden="true"> *</span>
        </label>
        <input {...field("name")} type="text" required minLength={2} maxLength={80} autoComplete="name" enterKeyHint="next" />
        <FieldError id="book-name-error">{t.nameError}</FieldError>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-phone" className="text-sm font-[650]">
          {t.phone}
          <span aria-hidden="true"> *</span>
        </label>
        <input {...field("phone")} type="tel" required maxLength={20} autoComplete="tel" inputMode="tel" enterKeyHint="next" aria-describedby="book-phone-hint" />
        <FieldError id="book-phone-error">{t.phoneError}</FieldError>
        <p id="book-phone-hint" className="text-[0.8125rem] text-[var(--carta-mute)]">
          {t.phoneHint}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-email" className="text-sm font-[650]">
          {t.email}
          <span aria-hidden="true"> *</span>
        </label>
        <input
          {...field("email")}
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          aria-describedby="book-email-hint"
        />
        <FieldError id="book-email-error">{t.emailError}</FieldError>
        <p id="book-email-hint" className="text-[0.8125rem] text-[var(--carta-mute)]">
          {t.emailHint}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-comment" className="text-sm font-[650]">
          {t.comment}
        </label>
        <textarea id="book-comment" name="comment" rows={3} maxLength={500} defaultValue={v.comment} aria-describedby="book-comment-hint" className="input py-3" />
        <p id="book-comment-hint" className="text-[0.8125rem] text-[var(--carta-mute)]">
          {t.commentHint}
        </p>
      </div>

      {/* Campo trampa (RES-14): fuera de la vista, del tabulador y del lector de pantalla. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="book-website">{t.honeypot}</label>
        <input id="book-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div className="flex flex-col">
        <p id="book-privacy-info" className="mb-2 text-[0.8125rem] leading-snug text-[var(--carta-mute)]">
          {privacy.info}{" "}
          <a href={privacy.href} target="_blank" rel="noopener" className="link">
            {t.privacyLink}
            <span className="sr-only"> {t.opensInNewTab}</span>
          </a>
        </p>
        <label className="check">
          <input
            type="checkbox"
            name="privacy"
            required
            aria-describedby="book-privacy-info"
            aria-invalid={invalid("privacy") ? "true" : "false"}
            data-error="book-privacy-error"
            data-server-invalid={invalid("privacy") ? "true" : undefined}
          />
          <span>{t.privacy}</span>
        </label>
        {invalid("privacy") ? (
          <p id="book-privacy-error" className="text-sm text-tomato-ink">
            {t.privacyError}
          </p>
        ) : null}
        <label className="check">
          <input type="checkbox" name="marketing" defaultChecked={v.marketing} />
          <span>{t.marketing(venueName)}</span>
        </label>
        {whatsappReminder ? (
          <>
            <label className="check">
              <input type="checkbox" name="whatsappOptIn" defaultChecked={v.whatsappOptIn} aria-describedby="book-whatsapp-hint" />
              <span>{t.whatsappReminder}</span>
            </label>
            <p id="book-whatsapp-hint" className="-mt-1.5 mb-1 pl-8 text-[0.8125rem] leading-snug text-[var(--carta-mute)]">
              {t.whatsappReminderHint}
            </p>
          </>
        ) : null}
        {reviewRequest ? (
          <>
            <p id="book-review-notice" className="mt-3 text-[0.8125rem] leading-snug text-[var(--carta-mute)]">
              {t.reviewNotice}
            </p>
            <label className="check">
              <input type="checkbox" name="reviewOptOut" defaultChecked={v.reviewOptOut} aria-describedby="book-review-notice" />
              <span>{t.reviewOptOut}</span>
            </label>
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <SubmitButton className="btn btn-primary btn-lg w-full" pendingLabel={waitlist ? t.waitlistSubmitting : t.submitting}>
          {waitlist ? t.waitlistSubmit : t.submit}
        </SubmitButton>
        {policyText ? <p className="text-center text-sm text-[var(--carta-mute)]">{policyText}</p> : null}
      </div>
      <div ref={announcerRef} aria-live="polite" className="sr-only" />
    </form>
  );
}
