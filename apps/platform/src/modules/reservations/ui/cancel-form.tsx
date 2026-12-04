"use client";

import { useActionState, useEffect, useRef } from "react";
import { reservationNotices } from "@/i18n/es-avisos";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import type { CancelFormState } from "../actions";

const t = reservationNotices.cancelPage;

type CancelAction = (state: CancelFormState) => Promise<CancelFormState>;

/** RES-06: botón "Cancelar reserva" del enlace del email. Funciona sin JavaScript (Server Action). */
export function CancelForm({ action, venuePhone, bookHref }: { action: CancelAction; venuePhone: string | null; bookHref: string }) {
  const [state, formAction] = useActionState<CancelFormState>(action, { status: "idle" });
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status !== "idle") resultRef.current?.focus();
  }, [state]);

  if (state.status === "cancelled") {
    return (
      <div ref={resultRef} tabIndex={-1} role="status" className="flex flex-col gap-4 outline-none">
        <p className="text-[1.25rem] font-[750]">{t.done}</p>
        <a href={bookHref} className="btn self-start">
          {t.newReservation}
        </a>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div ref={resultRef} tabIndex={-1} className="outline-none">
        {state.status === "error" ? (
          <Alert>{state.code === "TOO_LATE" ? (venuePhone ? `${t.tooLate} ${venuePhone}` : t.tooLateNoPhone) : state.code === "INVALID" ? t.invalid : t.error}</Alert>
        ) : null}
      </div>
      <SubmitButton className="btn btn-primary btn-lg w-full" pendingLabel={t.submitting}>
        {t.submit}
      </SubmitButton>
    </form>
  );
}
