import { es } from "@/i18n/es";
import { SubmitButton } from "@/ui/forms/submit-button";
import { adminAddSiteForFreeAction, adminStartSiteSetupAction } from "../actions";
import type { SiteSetupView } from "../application/site-setup";
import { formatEuros } from "../domain/amounts";
import { fullSetupCents } from "../domain/setup-price";
import { SetupChoice } from "./setup-choice";

const d = es.billing.admin.detail;
const t = d.site;

/** BILL-04 · "Añadir la web" en la ficha de un local que ya paga carta o reservas (superadmin). */
export function SiteSetupCard({ tenantId, setup }: { tenantId: string; setup: SiteSetupView }) {
  const linkCents = setup.state === "AVAILABLE" ? setup.link?.setupCents : undefined;
  // Al generar otro enlace se propone el mismo importe rebajado que llevaba el anterior.
  const reducedCents = linkCents !== undefined && linkCents < fullSetupCents("site_setup") ? linkCents : null;
  return (
    <section aria-labelledby="site-setup-title" className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-5">
      <h2 id="site-setup-title" className="text-[1.25rem] font-[750]">
        {t.title}
      </h2>
      {setup.state === "PROCESSING" ? <p>{t.processing}</p> : null}
      {setup.state === "BLOCKED" ? <p>{d.errors[setup.code]}</p> : null}
      {setup.state === "AVAILABLE" ? (
        <>
          <p className="max-w-[62ch]">{t.intro(formatEuros(fullSetupCents("site_setup")))}</p>
          <p className="max-w-[62ch]">
            {(setup.becomesPack ? t.feePack : t.fee)(formatEuros(setup.currentCents), formatEuros(setup.monthlyCents))}
          </p>
          <p className="max-w-[62ch] text-sm text-mute">{t.prorated}</p>
          {setup.hadSite ? <p className="max-w-[62ch] rounded-xl border-2 border-saffron p-3 text-sm">{t.hadSite}</p> : null}
          {setup.link ? (
            <div className="flex flex-col gap-2 rounded-xl border-2 border-saffron p-3">
              <p className="font-[650]">{t.link(formatEuros(setup.link.setupCents))}</p>
              <p className="text-sm break-all">
                <a href={setup.link.url} className="link">
                  {setup.link.url}
                </a>
              </p>
              <p className="text-sm text-mute">
                {d.linkValidUntil(setup.link.expiresAt)} {d.copyHint}
              </p>
            </div>
          ) : null}
          <form action={adminStartSiteSetupAction} className="flex flex-col gap-3">
            <input type="hidden" name="tenantId" value={tenantId} />
            <SetupChoice
              modes={["full", "reduced"]}
              defaultMode={reducedCents === null ? "full" : "reduced"}
              defaultEuros={reducedCents === null ? "" : String(Math.ceil(reducedCents / 100))}
            />
            <label className="check">
              <input type="checkbox" name="email" defaultChecked />
              <span>{t.email}</span>
            </label>
            <SubmitButton className={`btn self-start ${setup.link ? "" : "btn-primary"}`} pendingLabel={`${setup.link ? d.renew : t.submit}…`}>
              {setup.link ? d.renew : t.submit}
            </SubmitButton>
          </form>
          <details className="border-t border-line pt-3">
            <summary className="cursor-pointer py-2 font-[650]">{t.freeTitle}</summary>
            <form action={adminAddSiteForFreeAction} className="flex flex-col gap-3 pt-2">
              <input type="hidden" name="tenantId" value={tenantId} />
              <p className="max-w-[62ch] text-sm">{t.freeBody}</p>
              <label className="check">
                <input type="checkbox" name="agreed" required />
                <span>{t.freeAgreed(formatEuros(setup.monthlyCents))}</span>
              </label>
              <SubmitButton className="btn self-start" pendingLabel={`${t.freeSubmit}…`}>
                {t.freeSubmit}
              </SubmitButton>
            </form>
          </details>
        </>
      ) : null}
    </section>
  );
}
