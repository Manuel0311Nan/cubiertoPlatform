"use client";

import { useActionState } from "react";
import { reservationsDay as t } from "@/i18n/es-sala";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import type { StaffAction } from "../domain/status";
import { reservationActionAction, type RowActionState } from "../staff-actions";

/**
 * RES-08: acciones de un toque de una reserva (Confirmar, Sentar, Completar, No presentado). Cancelar
 * pide confirmación antes. Un formulario por acción: funcionan sin JavaScript.
 */
export function RowActions({ id, actions, name, time }: { id: string; actions: StaffAction[]; name: string; time: string }) {
  const [state, formAction] = useActionState<RowActionState, FormData>(reservationActionAction, { status: "idle" });
  if (actions.length === 0) return null;
  const oneTap = actions.filter((a) => a !== "cancel");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        {oneTap.map((action) => (
          <form key={action} action={formAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="action" value={action} />
            <SubmitButton
              className={`btn min-h-11 px-3.5 text-sm ${action === "seat" || action === "confirm" ? "btn-primary" : ""}`}
              pendingLabel={t.actions.working}
              aria-label={t.actions.label(t.actions[action], name, time)}
            >
              {t.actions[action]}
            </SubmitButton>
          </form>
        ))}
        {actions.includes("cancel") ? (
          <details className="text-sm">
            <summary className="btn min-h-11 cursor-pointer list-none px-3.5" aria-label={t.actions.label(t.actions.cancel, name, time)}>
              {t.actions.cancel}
            </summary>
            <div className="mt-2 flex flex-col gap-2 rounded-xl border-2 border-tomato bg-white p-3">
              <p>{t.actions.cancelConfirm}</p>
              <form action={formAction}>
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="action" value="cancel" />
                <SubmitButton className="btn min-h-11 border-tomato px-3.5 text-tomato-ink" pendingLabel={t.actions.working}>
                  {t.actions.cancelYes}
                </SubmitButton>
              </form>
            </div>
          </details>
        ) : null}
      </div>
      {state.status === "error" ? <Alert>{t.actions.error}</Alert> : null}
    </div>
  );
}
