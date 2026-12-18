import { support } from "@/i18n/es-soporte";
import { IMPERSONATION_MINUTES } from "../domain/impersonation";
import type { ImpersonationLogEntry } from "../application/impersonation";
import { startImpersonationAction } from "../impersonation-actions";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";

const t = support.admin;

const dateTime = new Intl.DateTimeFormat("es-ES", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Madrid" });

/** PLT-09 · ficha del local (D21): "Entrar en su panel" con motivo, y las últimas entradas. */
export function ImpersonationAdminCard({ tenantId, error, log }: { tenantId: string; error?: string; log: ImpersonationLogEntry[] }) {
  const errorText = error ? (t.errors[error] ?? t.errors.REASON_REQUIRED) : null;
  return (
    <section id="entrar" aria-labelledby="impersonate-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-5">
      <h2 id="impersonate-title" className="text-[1.25rem] font-[750]">
        {t.title}
      </h2>
      <p className="text-sm text-mute">{t.intro}</p>
      {errorText ? <Alert>{errorText}</Alert> : null}
      <form action={startImpersonationAction} aria-labelledby="impersonate-title" className="flex flex-col gap-3">
        <input type="hidden" name="tenantId" value={tenantId} />
        <div className="field flex flex-col gap-1">
          <label htmlFor="impersonate-reason" className="text-sm font-[650]">
            {t.reasonLabel} <span aria-hidden="true">*</span>
          </label>
          <input
            id="impersonate-reason"
            name="reason"
            type="text"
            required
            minLength={3}
            maxLength={200}
            aria-describedby="impersonate-reason-hint"
            aria-invalid={errorText ? true : undefined}
            className="input"
          />
          <p id="impersonate-reason-hint" className="text-[0.8125rem] text-mute">
            {t.reasonHint}
          </p>
        </div>
        <p className="text-sm text-mute">{t.duration(IMPERSONATION_MINUTES)}</p>
        <SubmitButton className="btn btn-primary self-start" pendingLabel={`${t.submit}…`}>
          {t.submit}
        </SubmitButton>
      </form>

      <h3 className="mt-2 font-[700]">{t.logTitle}</h3>
      {log.length === 0 ? (
        <p className="text-sm text-mute">{t.logEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {log.map((entry, index) => (
            <li key={index}>
              <time dateTime={entry.at.toISOString()}>{dateTime.format(entry.at)}</time> · {t.logActions[entry.action] ?? entry.action}
              {entry.actor ? ` · ${entry.actor}` : ""}
              {entry.reason ? <span className="text-mute"> · {entry.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
