import { venueSiteAdmin as t } from "@/i18n/es-sitio";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { adminSaveWebsiteAction } from "../actions";
import type { WebsiteSnapshot } from "../domain/venue-site";

/**
 * WEB-16 en la ficha del local del superadmin (D21): adónde lleva `<slug>.<dominio>` y el
 * formulario para apuntar el dominio y el estado de su web (WEB-17 paso 5).
 */
export function WebsiteAdminCard({
  tenantId,
  website,
  siteUrl,
  result,
}: {
  tenantId: string;
  website: WebsiteSnapshot & { liveAt: Date | null };
  siteUrl: string;
  result: string | undefined;
}) {
  const redirects = website.status === "LIVE" && website.primaryDomain;
  return (
    <section id="web" aria-labelledby="web-title" className="flex scroll-mt-6 flex-col gap-3 rounded-2xl border border-line bg-white p-5">
      <h2 id="web-title" className="text-[1.25rem] font-[750]">
        {t.title}
      </h2>
      <p className="text-[0.9375rem]">
        {t.subdomain}{" "}
        <a href={siteUrl} className="link break-all" target="_blank" rel="noreferrer">
          {siteUrl.replace(/^https?:\/\//, "")}
        </a>{" "}
        {redirects ? t.redirectsTo(website.primaryDomain!) : t.showsMinimal}
      </p>
      {website.liveAt ? <p className="text-sm text-mute">{t.liveSince(website.liveAt)}</p> : null}
      {result === "ok" ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm leading-snug">
          {t.saved}
        </p>
      ) : result ? (
        <Alert>{t.errors[result] ?? t.errors.INVALID_DOMAIN}</Alert>
      ) : null}
      <form action={adminSaveWebsiteAction} className="flex flex-col gap-3">
        <input type="hidden" name="tenantId" value={tenantId} />
        <div className="flex flex-col gap-1">
          <label htmlFor="web-domain" className="text-sm font-[650]">
            {t.domainLabel}
          </label>
          <input
            id="web-domain"
            name="primaryDomain"
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={253}
            defaultValue={website.primaryDomain ?? ""}
            placeholder="casabrezo.es"
            aria-describedby="web-domain-hint"
            className="input"
          />
          <p id="web-domain-hint" className="text-[0.8125rem] text-mute">
            {t.domainHint}
          </p>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-[650]">{t.statusLegend}</legend>
          {(["IN_PROGRESS", "LIVE", "PAUSED"] as const).map((status) => (
            <label key={status} className="check">
              <input type="radio" name="status" value={status} defaultChecked={website.status === status} />
              <span>
                {t.status[status]}
                <span className="block text-sm text-mute">{t.statusHint[status]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <SubmitButton className="btn btn-primary self-start" pendingLabel={`${t.save}…`}>
          {t.save}
        </SubmitButton>
      </form>
    </section>
  );
}
