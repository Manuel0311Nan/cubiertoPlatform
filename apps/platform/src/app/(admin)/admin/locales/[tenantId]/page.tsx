import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { es } from "@/i18n/es";
import { adminModuleOverrideAction, adminRenewCheckoutAction, adminStartCheckoutAction } from "@/modules/billing/actions";
import { getTenantBillingAdmin } from "@/modules/billing/application/admin";
import { isBillingEnabled } from "@/modules/billing/application/deps";
import { getSiteSetupView } from "@/modules/billing/application/site-setup";
import { formatEuros } from "@/modules/billing/domain/amounts";
import { fullSetupCents, SETUP_MODES } from "@/modules/billing/domain/setup-price";
import { SetupChoice } from "@/modules/billing/ui/setup-choice";
import { SiteSetupCard } from "@/modules/billing/ui/site-setup-card";
import { listImpersonationLog } from "@/modules/identity/application/impersonation";
import { ImpersonationAdminCard } from "@/modules/identity/ui/impersonation-admin-card";
import { appBaseUrl } from "@/modules/menu/infra/app-url";
import { getWebsiteAdmin } from "@/modules/sites/application/venue-site";
import { WebsiteAdminCard } from "@/modules/sites/ui/website-admin-card";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";

const t = es.billing.admin.detail;

type Params = Promise<{ tenantId: string }>;
type Search = Promise<{ alta?: string; pago?: string; error?: string; modulo?: string; m?: string; web?: string; entrar?: string }>;

/** `<slug>.<PLATFORM_DOMAIN>` con el mismo protocolo y puerto que `app.` (en local, `<slug>.localhost:3000`). */
function venueSiteUrl(slug: string): string {
  const url = new URL(appBaseUrl());
  url.hostname = url.hostname.replace(/^app\./, `${slug}.`);
  return url.origin;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { tenantId } = await params;
  const data = await getTenantBillingAdmin(tenantId);
  return { title: data ? t.metaTitle(data.tenant.name) : es.admin.tenants.metaTitle };
}

function stripeDashboardUrl(customerId: string): string {
  const test = !(process.env.STRIPE_SECRET_KEY ?? "").includes("_live_");
  return `https://dashboard.stripe.com/${test ? "test/" : ""}customers/${customerId}`;
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm leading-snug">
      {children}
    </p>
  );
}

/** PLT-09 y BILL-12 (mínimo) · D21: el cobro de un local y sus módulos, con suspensión manual. */
export default async function TenantDetailPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ tenantId }, query] = await Promise.all([params, searchParams]);
  const data = await getTenantBillingAdmin(tenantId);
  if (!data) notFound();
  const { tenant, subscription, pendingCheckout, setupDiscount } = data;
  const pendingSetup = pendingCheckout?.request.setupCents;
  const billingEnabled = isBillingEnabled();
  const [website, impersonationLog, siteSetup] = await Promise.all([
    getWebsiteAdmin(tenant.id),
    listImpersonationLog(tenant.id),
    billingEnabled ? getSiteSetupView(tenant.id, new Date()) : null,
  ]);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-5 py-7 md:px-8">
      <Link href="/admin" className="link self-start">
        {t.back}
      </Link>
      <div>
        <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{tenant.name}</h1>
        <p className="mt-1 text-mute">
          {tenant.slug}
          {data.ownerEmail ? ` · ${data.ownerEmail}` : ""}
        </p>
      </div>

      {query.alta === "pago" ? <Notice>{t.createdWithPayment}</Notice> : null}
      {query.alta === "pago-fallido" ? <Alert>{t.paymentFailed}</Alert> : null}
      {query.pago === "listo" ? <Notice>{t.checkoutCreated}</Notice> : null}
      {query.pago === "web" ? <Notice>{t.site.created}</Notice> : null}
      {query.pago === "web-enviado" ? <Notice>{t.site.createdAndSent}</Notice> : null}
      {query.pago === "web-gratis" ? <Notice>{t.site.addedFree}</Notice> : null}
      {query.error ? <Alert>{t.errors[query.error] ?? t.errors.STRIPE_ERROR}</Alert> : null}
      {query.modulo === "ok" ? <Notice>{t.overrideSaved}</Notice> : null}
      {query.modulo === "REASON_REQUIRED" ? <Alert>{t.reasonRequired}</Alert> : null}

      <ImpersonationAdminCard tenantId={tenant.id} error={query.entrar} log={impersonationLog} />

      <section aria-labelledby="payment-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-5">
        <h2 id="payment-title" className="text-[1.25rem] font-[750]">
          {t.paymentTitle}
        </h2>
        {!billingEnabled ? <p className="text-sm text-mute">{t.noStripe}</p> : null}
        {subscription ? (
          <ul className="flex flex-col gap-1 text-[0.9375rem]">
            <li>{t.plan(es.billing.plan.planNames[subscription.plan])}</li>
            <li>{t.fee(formatEuros(subscription.monthlyCents), formatEuros(subscription.monthlyWithVatCents))}</li>
            {subscription.discount?.percentOff ? (
              <li>{t.coupon(subscription.discount.percentOff, subscription.discount.end ? new Date(subscription.discount.end) : null)}</li>
            ) : null}
            <li>{t.stripeStatus(data.stripeStatus ?? "")}</li>
          </ul>
        ) : data.stripeStatus ? (
          <p>{t.stripeStatus(data.stripeStatus)}</p>
        ) : null}
        <p className="text-[0.9375rem]">
          {data.lastInvoice
            ? t.lastPayment(
                data.lastInvoice.issuedAt,
                formatEuros(data.lastInvoice.totalCents),
                es.billing.plan.invoiceStatus[data.lastInvoice.status] ?? data.lastInvoice.status,
              )
            : t.noInvoice}
        </p>
        {setupDiscount ? (
          <p className="text-[0.9375rem]">
            {t.setupDiscount(formatEuros(setupDiscount.totalCents), formatEuros(setupDiscount.fullCents), setupDiscount.at)}
          </p>
        ) : null}
        {tenant.stripeCustomerId ? (
          <a href={stripeDashboardUrl(tenant.stripeCustomerId)} className="link self-start py-1" target="_blank" rel="noreferrer">
            {t.stripeLink}
          </a>
        ) : null}

        {pendingCheckout ? (
          <div className="flex flex-col gap-2 rounded-xl border-2 border-saffron p-3">
            <p className="font-[650]">{t.pendingLink}</p>
            {pendingSetup !== undefined ? (
              <p className="text-sm">{t.setupPending(formatEuros(pendingSetup), formatEuros(pendingCheckout.request.setupFullCents ?? 0))}</p>
            ) : null}
            {!pendingCheckout.expired && pendingCheckout.url && pendingCheckout.expiresAt ? (
              <>
                <p className="text-sm break-all">
                  <a href={pendingCheckout.url} className="link">
                    {pendingCheckout.url}
                  </a>
                </p>
                <p className="text-sm text-mute">
                  {t.linkValidUntil(pendingCheckout.expiresAt)} {t.copyHint}
                </p>
              </>
            ) : (
              <p className="text-sm">{t.linkExpired}</p>
            )}
            {billingEnabled ? (
              <form action={adminRenewCheckoutAction}>
                <input type="hidden" name="tenantId" value={tenant.id} />
                <SubmitButton className="btn min-h-11 px-3.5 text-sm" pendingLabel={`${t.renew}…`}>
                  {t.renew}
                </SubmitButton>
              </form>
            ) : null}
          </div>
        ) : null}
      </section>

      {billingEnabled && !subscription ? (
        <section aria-labelledby="checkout-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-5">
          <h2 id="checkout-title" className="text-[1.25rem] font-[750]">
            {t.checkoutTitle}
          </h2>
          <p className="text-sm text-mute">{t.checkoutIntro}</p>
          <form action={adminStartCheckoutAction} aria-labelledby="checkout-title" className="flex flex-col gap-3">
            <input type="hidden" name="tenantId" value={tenant.id} />
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-[650]">{es.admin.createTenant.modulesLegend}</legend>
              {data.modules.map(({ module }) => (
                <label key={module} className="check">
                  <input type="checkbox" name="modules" value={module} defaultChecked={pendingCheckout?.request.modules.includes(module)} />
                  <span>{es.modules[module].name}</span>
                </label>
              ))}
            </fieldset>
            <label className="check">
              <input type="checkbox" name="pilot" defaultChecked={pendingCheckout?.request.pilot} aria-describedby="pilot-hint" />
              <span>
                {t.pilotLabel(formatEuros(fullSetupCents("pilot_setup")))}
                <span id="pilot-hint" className="block text-sm text-mute">
                  {t.pilotHint}
                </span>
              </span>
            </label>
            <SetupChoice
              modes={SETUP_MODES}
              hint={es.billing.admin.setup.hint}
              defaultMode={pendingSetup === undefined ? "full" : pendingSetup === 0 ? "free" : "reduced"}
              defaultEuros={pendingSetup ? String(Math.ceil(pendingSetup / 100)) : ""}
            />
            <SubmitButton className="btn btn-primary self-start" pendingLabel={`${t.checkoutSubmit}…`}>
              {t.checkoutSubmit}
            </SubmitButton>
          </form>
        </section>
      ) : null}

      {siteSetup ? <SiteSetupCard tenantId={tenant.id} setup={siteSetup} /> : null}

      <WebsiteAdminCard tenantId={tenant.id} website={website} siteUrl={venueSiteUrl(tenant.slug)} result={query.web} />

      <section aria-labelledby="modules-title" className="flex flex-col gap-3">
        <h2 id="modules-title" className="text-[1.5rem] font-[750] tracking-[-0.02em]">
          {t.modulesTitle}
        </h2>
        <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
          {data.modules.map(({ module, status, overrideReason }) => {
            const name = es.modules[module].name;
            const reasonId = `reason-${module}`;
            return (
              <li key={module} className="flex flex-col gap-2 px-4 py-3">
                <p>
                  <b className="font-[700]">{name}</b> · {status ? (t.moduleStatus[status] ?? status) : t.noModule}
                  {overrideReason ? <span className="block text-sm text-mute">{t.override(overrideReason)}</span> : null}
                </p>
                <form action={adminModuleOverrideAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="tenantId" value={tenant.id} />
                  <input type="hidden" name="module" value={module} />
                  <div className="field flex min-w-[14rem] flex-1 flex-col gap-1">
                    <label htmlFor={reasonId} className="text-sm font-[650]">
                      {t.reasonLabel(name)}
                    </label>
                    <input id={reasonId} name="reason" type="text" maxLength={200} aria-describedby={`${reasonId}-hint`} className="input" />
                    <p id={`${reasonId}-hint`} className="text-[0.8125rem] text-mute">
                      {t.reasonHint}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 pb-6">
                    {status !== "SUSPENDED" ? (
                      <button type="submit" name="action" value="SUSPEND" className="btn min-h-11 px-3.5 text-sm">
                        {t.suspend}
                      </button>
                    ) : null}
                    {status !== "ACTIVE" ? (
                      <button type="submit" name="action" value="ACTIVATE" className="btn min-h-11 px-3.5 text-sm">
                        {t.activate}
                      </button>
                    ) : null}
                    {overrideReason ? (
                      <button type="submit" name="action" value="RELEASE" className="btn min-h-11 px-3.5 text-sm">
                        {t.release}
                      </button>
                    ) : null}
                  </div>
                </form>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
