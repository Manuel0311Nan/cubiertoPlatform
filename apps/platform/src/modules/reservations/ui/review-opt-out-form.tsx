"use client";

import { useActionState, useEffect, useRef } from "react";
import { reservationNotices } from "@/i18n/es-avisos";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import type { ReviewOptOutFormState } from "../actions";

const t = reservationNotices.reviewOptOutPage;

type OptOutAction = (state: ReviewOptOutFormState) => Promise<ReviewOptOutFormState>;

/**
 * RES-19: baja del email de reseña. Un botón (POST) en lugar de darse de baja al abrir el enlace:
 * así un antivirus que abre los enlaces del correo no da de baja a nadie sin querer.
 */
export function ReviewOptOutForm({ action, venueName, submitLabel, pendingLabel }: { action: OptOutAction; venueName: string; submitLabel: string; pendingLabel: string }) {
  const [state, formAction] = useActionState<ReviewOptOutFormState>(action, { status: "idle" });
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status !== "idle") resultRef.current?.focus();
  }, [state]);

  if (state.status === "done") {
    return (
      <div ref={resultRef} tabIndex={-1} role="status" className="flex flex-col gap-2 outline-none">
        <h2 className="text-[1.25rem] font-[750]">{t.title}</h2>
        <p>{t.body(venueName)}</p>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div ref={resultRef} tabIndex={-1} className="outline-none">
        {state.status === "invalid" ? <Alert>{t.invalid}</Alert> : null}
      </div>
      <SubmitButton className="btn btn-primary btn-lg w-full" pendingLabel={pendingLabel}>
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
