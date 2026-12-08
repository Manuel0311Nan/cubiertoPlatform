"use client";

import { useActionState } from "react";
import { adminPrivacy as t } from "@/i18n/es-rgpd";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { anonymizeCustomerAction, searchDataSubjectsAction, type AnonymizeState, type PrivacySearchState } from "../actions";
import type { CustomerMatch } from "../application/subjects";

/** PLT-10 · Una fila de comensal: descargar sus datos o anonimizarlo con la referencia de la petición. */
function CustomerRow({ customer }: { customer: CustomerMatch }) {
  const [state, action] = useActionState<AnonymizeState, FormData>(anonymizeCustomerAction, { status: "idle" });
  const anonymized = customer.anonymized || state.status === "done";
  const referenceId = `ref-${customer.id}`;
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <b className="font-[700]">{customer.tenantName}</b>
          <span>{(!anonymized && customer.name) || <span className="text-mute">{t.customers.noName}</span>}</span>
          {anonymized ? null : <span className="text-sm text-mute">{[customer.email, customer.phone].filter(Boolean).join(" · ")}</span>}
          <span className="text-sm text-mute">
            {t.customers.columns.reservations}: {customer.reservations}
          </span>
        </div>
        {anonymized ? <span className="rounded-full bg-line px-2.5 py-1 text-sm font-[650]">{t.customers.anonymized}</span> : null}
      </div>
      {state.status === "done" ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm">
          {t.customers.done}
        </p>
      ) : null}
      {state.status === "not_found" ? <Alert>{t.customers.notFound}</Alert> : null}
      {state.status === "error" ? <Alert>{t.customers.error}</Alert> : null}
      <div className="flex flex-wrap items-start gap-3">
        <a
          href={`/admin/rgpd/comensal/${customer.tenantId}/${customer.id}`}
          download
          className="btn min-h-11 px-3.5 text-sm"
          aria-label={t.customers.exportLabel(customer.tenantName)}
        >
          {t.customers.export}
        </a>
        {anonymized ? null : (
          <details className="text-sm">
            <summary className="btn min-h-11 cursor-pointer list-none px-3.5" aria-label={t.customers.anonymizeLabel(customer.tenantName)}>
              {t.customers.anonymize}
            </summary>
            <form action={action} className="mt-2 flex max-w-[34rem] flex-col gap-2 rounded-xl border-2 border-tomato bg-white p-3">
              <p>{t.customers.anonymizeConfirm}</p>
              <input type="hidden" name="tenantId" value={customer.tenantId} />
              <input type="hidden" name="customerId" value={customer.id} />
              <label htmlFor={referenceId} className="font-[650]">
                {t.customers.reference}
              </label>
              <input
                id={referenceId}
                name="reference"
                required
                minLength={3}
                maxLength={120}
                aria-describedby={`${referenceId}-hint`}
                aria-invalid={state.status === "invalid" ? "true" : "false"}
                className="input"
              />
              <p id={`${referenceId}-hint`} className="text-mute">
                {state.status === "invalid" ? t.customers.referenceError : t.customers.referenceHint}
              </p>
              <SubmitButton className="btn min-h-11 self-start border-tomato px-3.5 text-tomato-ink" pendingLabel={`${t.customers.confirm}…`}>
                {t.customers.confirm}
              </SubmitButton>
            </form>
          </details>
        )}
      </div>
    </li>
  );
}

/**
 * PLT-10 · Buscar a quien pide sus datos (D16 en el superadmin). La búsqueda va por Server Action:
 * el email o el teléfono no quedan en la dirección. Funciona sin JavaScript (formulario normal).
 */
export function PrivacySearch() {
  const [state, action] = useActionState<PrivacySearchState, FormData>(searchDataSubjectsAction, { status: "idle" });
  const query = state.status === "idle" ? "" : state.query;
  return (
    <div className="flex flex-col gap-6">
      <form action={action} role="search" className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-[16rem] flex-1 flex-col gap-1.5">
          <label htmlFor="privacy-q" className="text-sm font-[650]">
            {t.search.label}
          </label>
          <input
            id="privacy-q"
            name="q"
            type="search"
            required
            defaultValue={query}
            key={query}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="privacy-q-hint"
            aria-invalid={state.status === "invalid" ? "true" : "false"}
            className="input"
          />
          <p id="privacy-q-hint" className="text-sm text-mute">
            {t.search.hint}
          </p>
        </div>
        <SubmitButton className="btn btn-primary mb-7" pendingLabel={`${t.search.submit}…`}>
          {t.search.submit}
        </SubmitButton>
      </form>

      {state.status === "invalid" ? <Alert>{t.search.tooShort}</Alert> : null}

      {state.status === "ok" ? (
        <div className="flex flex-col gap-6" aria-live="polite">
          <section aria-labelledby="privacy-customers" className="flex flex-col gap-2">
            <h2 id="privacy-customers" className="text-[1.25rem] font-[750]">
              {t.customers.title}
            </h2>
            {state.customers.length === 0 ? (
              <p className="text-mute">{t.customers.none}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
                {state.customers.map((customer) => (
                  <CustomerRow key={customer.id} customer={customer} />
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="privacy-users" className="flex flex-col gap-2">
            <h2 id="privacy-users" className="text-[1.25rem] font-[750]">
              {t.users.title}
            </h2>
            {state.users.length === 0 ? (
              <p className="text-mute">{t.users.none}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
                {state.users.map((user) => (
                  <li key={user.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <span className="flex flex-col gap-0.5">
                      <b className="font-[700]">{user.email}</b>
                      <span className="text-sm text-mute">{t.users.tenants(user.tenants.join(", "))}</span>
                    </span>
                    <a href={`/admin/rgpd/usuario/${user.id}`} download className="btn min-h-11 px-3.5 text-sm" aria-label={t.users.exportLabel(user.email)}>
                      {t.users.export}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
