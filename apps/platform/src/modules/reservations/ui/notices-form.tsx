"use client";

import { useActionState } from "react";
import { es } from "@/i18n/es";
import { Alert, Saved } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { saveNoticeSettingsAction, type NoticeSettingsFormState } from "../actions";

const t = es.reservationSettings.notices;

interface Props {
  reminderEnabled: boolean;
  reviewRequestEnabled: boolean;
  hasReviewUrl: boolean;
  /** RES-20: interruptor, si el canal está listo (n8n) y lo gastado del cupo este mes. */
  whatsapp: { enabled: boolean; channelReady: boolean; used: number; quota: number };
}

/** RES-05, RES-19 y RES-20: interruptores de los avisos automáticos. Sin enlace de Google, la reseña no se puede marcar. */
export function NoticesForm({ reminderEnabled, reviewRequestEnabled, hasReviewUrl, whatsapp }: Props) {
  const [state, formAction] = useActionState<NoticeSettingsFormState, FormData>(saveNoticeSettingsAction, { status: "idle" });
  return (
    <form action={formAction} aria-label={t.title} className="flex flex-col gap-5">
      {state.status === "error" ? <Alert>{state.code === "WHATSAPP_UNAVAILABLE" ? t.whatsappUnavailableError : t.noReviewUrl}</Alert> : null}
      <div className="flex flex-col gap-1">
        <label className="check">
          <input type="checkbox" name="reminderEnabled" defaultChecked={reminderEnabled} aria-describedby="notices-reminder-hint" />
          <span>{t.reminder}</span>
        </label>
        <p id="notices-reminder-hint" className="max-w-[62ch] text-[0.8125rem] leading-snug text-mute">
          {t.reminderHint}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label className="check">
          <input
            type="checkbox"
            name="whatsappEnabled"
            defaultChecked={whatsapp.enabled && whatsapp.channelReady}
            disabled={!whatsapp.channelReady}
            aria-describedby="notices-whatsapp-hint"
          />
          <span>{t.whatsapp}</span>
        </label>
        <div id="notices-whatsapp-hint" className="flex max-w-[62ch] flex-col gap-1 text-[0.8125rem] leading-snug text-mute">
          <p>{t.whatsappHint}</p>
          {whatsapp.channelReady ? (
            <>
              <p>{t.whatsappNeedsReminder}</p>
              <p className="font-[650] text-ink">{t.whatsappQuota(whatsapp.used, whatsapp.quota)}</p>
            </>
          ) : (
            <p>{t.whatsappUnavailable}</p>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="check">
          <input
            type="checkbox"
            name="reviewRequestEnabled"
            defaultChecked={reviewRequestEnabled && hasReviewUrl}
            disabled={!hasReviewUrl}
            aria-describedby="notices-review-hint"
          />
          <span>{t.review}</span>
        </label>
        <div id="notices-review-hint" className="flex max-w-[62ch] flex-col gap-1 text-[0.8125rem] leading-snug text-mute">
          <p>{t.reviewHint}</p>
          {hasReviewUrl ? (
            <p>{t.reviewLegal}</p>
          ) : (
            <p>
              {t.reviewNoUrl}{" "}
              <a href="/panel/ajustes/local" className="link">
                {t.reviewNoUrlLink}
              </a>
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <SubmitButton className="btn btn-primary" pendingLabel={es.settings.saving}>
          {t.save}
        </SubmitButton>
        <Saved show={state.status === "saved"}>{t.saved}</Saved>
      </div>
    </form>
  );
}
