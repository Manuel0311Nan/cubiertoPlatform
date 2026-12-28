import type { Metadata } from "next";
import Link from "next/link";
import { es } from "@/i18n/es";
import { openCustomerPortalAction, payPendingCheckoutAction, resumePlanAction } from "@/modules/billing/actions";
import { getModuleOptions, previewAddModule, previewRemoveModule } from "@/modules/billing/application/changes";
import { getBillingOverview, type SubscriptionView } from "@/modules/billing/application/overview";
import { formatEuros } from "@/modules/billing/domain/amounts";
import { ActivatingRefresh } from "@/modules/billing/ui/activating-refresh";
import { ConfirmAdd, ConfirmCancel, ConfirmRemove, ModuleChanges, parseChangeRequest } from "@/modules/billing/ui/module-changes";
import { requireOwner } from "@/modules/tenancy/panel";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";

const t = es.billing.plan;

export const metadata: Metadata = { title: t.metaTitle };

function paymentMethodText(subscription: SubscriptionView): string {
  const method = subscription.paymentMethod;
  if (!method) return t.noPaymentMethod;
  if (method.type === "card" && method.last4) {
    const brand = method.brand ? method.brand.charAt(0).toUpperCase() + method.brand.slice(1) : "Tarjeta";
    return t.card(brand, method.last4);
  }
  if (method.type === "sepa_debit") return t.sepa(method.last4);
  return t.noPaymentMethod;
}

function PlanCard({
  subscription,
  showModules,
  nextChargeWithVatCents,
}: {
  subscription: SubscriptionView;
  showModules: boolean;
  /** Con bajas programadas, el próximo cobro ya va sin los módulos que se quitan (BILL-06). */
  nextChargeWithVatCents: number;
}) {
  const inTrial = subscription.status === "trialing";
  const discountEnd = subscription.discount?.end ? new Date(subscription.discount.end) : null;
  return (
    <section aria-labelledby="plan-title" className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-5">
      <div>
        <h2 id="plan-title" className="text-sm font-[650] text-mute">
          {t.title}
        </h2>
        <p className="text-[1.5rem] font-[750] tracking-[-0.02em]">{t.planNames[subscription.plan]}</p>
        <p className="text-lg font-[650]">{t.perMonth(formatEuros(subscription.monthlyCents))}</p>
        <p className="text-sm text-mute">{t.withVat(formatEuros(subscription.monthlyWithVatCents))}</p>
        {subscription.discount?.percentOff && discountEnd ? (
          <p className="mt-1 text-sm">{t.pilotUntil(subscription.discount.percentOff, discountEnd)}</p>
        ) : null}
      </div>
      {showModules ? (
        <ul className="flex flex-col divide-y divide-line">
          {subscription.modules.map((module) => (
            <li key={module} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span>
                <b className="font-[650]">{es.modules[module].name}</b>
                <span className="block text-sm text-mute">{es.modules[module].detail}</span>
              </span>
              <span className="text-sm font-[650] text-bottle">{t.included}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {subscription.cancelAtPeriodEnd ? (
        <div className="flex flex-col gap-3 rounded-xl border-2 border-saffron p-3">
          <p className="text-sm">{t.endsOn(subscription.currentPeriodEnd)}</p>
          <form action={resumePlanAction}>
            <SubmitButton className="btn" pendingLabel={`${t.resume}…`}>
              {t.resume}
            </SubmitButton>
          </form>
        </div>
      ) : (
        <p className="text-sm">
          {inTrial
            ? t.trial(subscription.nextChargeAt)
            : t.nextCharge(subscription.nextChargeAt, formatEuros(nextChargeWithVatCents))}
        </p>
      )}
      <p className="text-sm text-mute">{t.noLockIn}</p>
    </section>
  );
}

/** BILL-10 · Ajustes → Plan y factura (D18). Solo el OWNER (el layout de Ajustes lo exige). */
export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ pago?: string; portal?: string; cambio?: string; m?: string; hecho?: string; error?: string }>;
}) {
  const panel = await requireOwner();
  const tenantId = panel.membership.tenantId;
  const now = new Date();
  const [overview, params, moduleOptions] = await Promise.all([
    getBillingOverview(tenantId, now),
    searchParams,
    getModuleOptions(tenantId, now),
  ]);
  const { subscription, pendingCheckout } = overview;
  // BILL-04: vuelve de pagar el alta de la web y el webhook aún no ha llegado. No se le ofrece pagar otra vez.
  const sitePaid = params.pago === "web" && subscription !== null && !subscription.modules.includes("SITE");
  const activating = params.pago === "ok" && !subscription;

  // BILL-04 a BILL-06: la confirmación de un cambio, con sus importes, sale de la URL (funciona sin JavaScript).
  const c = es.billing.changes;
  const request = subscription && moduleOptions?.canChange ? parseChangeRequest(params.cambio, params.m) : null;
  const addPreview = request?.kind === "add" ? await previewAddModule(tenantId, request.module, now) : null;
  const removePreview = request?.kind === "remove" ? await previewRemoveModule(tenantId, request.module, now) : null;
  const previewError = (addPreview?.ok === false ? addPreview.code : null) ?? (removePreview?.ok === false ? removePreview.code : null);
  const changeError = params.error ? c.errors[params.error] : undefined;
  const changeDone = params.hecho ? c.done[params.hecho] : undefined;

  return (
    <div className="flex max-w-[52rem] flex-col gap-6">
      {params.portal === "error" ? <Alert>{t.portalFailed}</Alert> : null}
      {params.pago === "error" ? <Alert>{t.payFailed}</Alert> : null}
      {changeError ? <Alert>{changeError}</Alert> : null}
      {previewError ? <Alert>{c.errors[previewError]}</Alert> : null}
      {changeDone ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-white p-3 text-sm">
          {changeDone}
        </p>
      ) : null}
      {sitePaid ? (
        <>
          <p role="status" className="rounded-xl border-2 border-bottle bg-white p-3 text-sm">
            {t.sitePaid}
          </p>
          <ActivatingRefresh active />
        </>
      ) : null}
      {params.pago === "web-cancelado" || (params.pago === "cancelado" && !subscription) ? (
        <p role="status" className="rounded-xl border-2 border-line bg-white p-3 text-sm">
          {t.canceled}
        </p>
      ) : null}

      {activating ? (
        <section role="status" aria-labelledby="activating-title" className="flex flex-col gap-2 rounded-2xl border-2 border-saffron bg-white p-5">
          <h2 id="activating-title" className="text-[1.25rem] font-[750]">
            {t.activatingTitle}
          </h2>
          <p>{t.activatingBody}</p>
          <p className="text-sm text-mute">{t.activatingSepa}</p>
          <Link href="/panel/ajustes/plan?pago=ok" className="link self-start py-2">
            {t.refresh}
          </Link>
          <ActivatingRefresh active />
        </section>
      ) : null}

      {subscription ? <PlanCard
          subscription={subscription}
          showModules={!moduleOptions}
          nextChargeWithVatCents={
            moduleOptions?.options.some((option) => option.state === "LEAVING")
              ? moduleOptions.nextMonthlyWithVatCents
              : subscription.monthlyWithVatCents
          }
        /> : null}

      {request?.kind === "add" && addPreview?.ok && subscription ? (
        <ConfirmAdd module={request.module} plan={addPreview} periodEnd={subscription.currentPeriodEnd} />
      ) : null}
      {request?.kind === "remove" && removePreview?.ok ? (
        <ConfirmRemove module={request.module} plan={removePreview} pilotDiscount={Boolean(subscription?.discount)} />
      ) : null}
      {request?.kind === "cancel" && subscription ? <ConfirmCancel periodEnd={subscription.currentPeriodEnd} /> : null}

      {subscription && moduleOptions ? <ModuleChanges options={sitePaid ? { ...moduleOptions, sitePayment: null, siteProcessing: true } : moduleOptions} /> : null}

      {!subscription && pendingCheckout && !activating ? (
        <section aria-labelledby="pending-title" className="flex flex-col gap-3 rounded-2xl border-2 border-saffron bg-white p-5">
          <h2 id="pending-title" className="text-[1.25rem] font-[750]">
            {t.pendingTitle}
          </h2>
          <p className="max-w-[62ch]">
            {t.pendingBody(pendingCheckout.request.modules.map((module) => es.modules[module].name).join(", "))}
          </p>
          <form action={payPendingCheckoutAction}>
            <SubmitButton className="btn btn-primary btn-lg" pendingLabel={`${t.pay}…`}>
              {t.pay}
            </SubmitButton>
          </form>
        </section>
      ) : null}

      {!subscription && !pendingCheckout && !activating ? (
        <section aria-labelledby="noplan-title" className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-5">
          <h2 id="noplan-title" className="text-[1.25rem] font-[750]">
            {t.noPlanTitle}
          </h2>
          <p>{t.noPlanBody}</p>
        </section>
      ) : null}

      {overview.isCustomer ? (
        <section aria-labelledby="payment-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-5">
          <h2 id="payment-title" className="text-[1.25rem] font-[750]">
            {t.paymentMethodTitle}
          </h2>
          {subscription ? <p>{paymentMethodText(subscription)}</p> : null}
          {overview.billingName || overview.billingTaxId ? (
            <p className="text-sm">
              <span className="font-[650]">{t.fiscalTitle}: </span>
              {t.fiscal(overview.billingName, overview.billingTaxId)}
            </p>
          ) : null}
          <form action={openCustomerPortalAction}>
            <SubmitButton className="btn" pendingLabel={`${t.manage}…`}>
              {t.manage}
            </SubmitButton>
          </form>
          <p className="max-w-[62ch] text-sm text-mute">{t.manageHint}</p>
        </section>
      ) : null}

      <section aria-labelledby="invoices-title" className="flex flex-col gap-3">
        <h2 id="invoices-title" className="text-[1.5rem] font-[750] tracking-[-0.02em]">
          {t.invoicesTitle}
        </h2>
        {overview.invoices.length === 0 ? (
          <p className="text-mute">{t.noInvoices}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
            {overview.invoices.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                <span className="min-w-[9rem] flex-1">
                  <b className="font-[650]">{t.invoiceDate(invoice.issuedAt)}</b>
                  <span className="block text-sm text-mute">
                    {[invoice.number, t.invoiceStatus[invoice.status]].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="font-[650] tabular-nums">{formatEuros(invoice.totalCents)}</span>
                {invoice.status === "open" && invoice.hostedUrl ? (
                  <a href={invoice.hostedUrl} className="btn btn-primary min-h-11 px-3.5 text-sm">
                    {es.billing.banner.payNow}
                  </a>
                ) : null}
                {invoice.pdfUrl ? (
                  <a href={invoice.pdfUrl} className="link py-2" aria-label={t.downloadLabel(invoice.number ?? "")}>
                    {t.download}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
