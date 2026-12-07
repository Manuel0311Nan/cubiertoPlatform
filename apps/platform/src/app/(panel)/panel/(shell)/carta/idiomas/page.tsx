import type { Metadata } from "next";
import Link from "next/link";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { es } from "@/i18n/es";
import { LANGUAGE_NAMES } from "@/i18n/carta-locales";
import { saveLocalesAction, startTranslationAction } from "@/modules/menu/actions";
import { listMenus } from "@/modules/menu/application/editor";
import { getTranslationOverview, syncTranslationJobs } from "@/modules/menu/application/translations";
import { SERVICE_PATH } from "@/modules/menu/domain/menu";
import { translationReviewPath, type TranslationLocale } from "@/modules/menu/domain/translation";
import { MenuTabs } from "@/modules/menu/ui/menu-tabs";
import { requirePanel } from "@/modules/tenancy/panel";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

const t = es.menu.translations;

export const metadata: Metadata = { title: t.metaTitle };
export const dynamic = "force-dynamic";

type Search = { aviso?: string; error?: string };

/** MENU-07 · Carta: idiomas (vista D12). Qué idiomas ofrece la carta y cómo va cada uno. Solo OWNER. */
export default async function TranslationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") redirect(SERVICE_PATH);
  const tenantId = panel.membership.tenantId;
  const query = await searchParams;
  // Lo que la IA terminó mientras nadie miraba (p. ej. un reintento) se pasa ahora a borradores.
  await syncTranslationJobs(tenantId);
  const [menus, overview] = await Promise.all([listMenus(tenantId), getTranslationOverview(tenantId)]);
  const enabled = overview.filter((o) => o.enabled);
  // Un número por pantalla: pulsar dos veces el mismo botón no encarga dos traducciones (AI-05).
  const batch = randomBytes(9).toString("base64url");
  const error = query.error === "nothingToTranslate" ? t.nothingToTranslate : query.error === "localeDisabled" ? t.localeDisabled : null;
  const name = (locale: TranslationLocale) => t.localeNames[locale];

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading section="menu" />
      <MenuTabs menus={menus} currentId="translations" />
      <div className="flex max-w-[48rem] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h2 className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">{t.title}</h2>
          <p className="max-w-[60ch]">{t.intro}</p>
        </div>
        {query.aviso === "localesSaved" ? (
          <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm">
            {t.localesSaved}
          </p>
        ) : null}
        {error ? <Alert>{error}</Alert> : null}

        <form action={saveLocalesAction} className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4 md:p-5">
          <fieldset className="flex flex-col gap-1" aria-describedby="locales-hint">
            <legend className="text-[1.125rem] font-[750]">{t.localesTitle}</legend>
            <p id="locales-hint" className="text-sm text-mute">
              {t.localesHint}
            </p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {overview.map((o) => (
                <label key={o.locale} className="check min-h-11 py-2">
                  <input type="checkbox" name="locales" value={o.locale} defaultChecked={o.enabled} />
                  <span>
                    {name(o.locale)}{" "}
                    <span lang={o.locale} className="text-mute">
                      ({LANGUAGE_NAMES[o.locale]})
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <SubmitButton className="btn self-start" pendingLabel={es.settings.saving}>
            {t.saveLocales}
          </SubmitButton>
        </form>

        {enabled.length === 0 ? <p className="text-mute">{t.noLocales}</p> : null}
        {enabled.length > 0 && overview[0]!.total === 0 ? <p>{t.emptyMenu}</p> : null}
        {enabled.length > 0 && overview[0]!.total > 0 ? (
          <ul className="flex flex-col gap-3">
            {enabled.map((o) => {
              const pending = o.missing + o.stale;
              const details = [o.draft > 0 ? t.draft(o.draft) : null, o.stale > 0 ? t.stale(o.stale) : null, o.missing > 0 ? t.missing(o.missing) : null].filter(Boolean);
              return (
                <li key={o.locale} className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4 md:p-5">
                  <div>
                    <h3 className="text-[1.125rem] font-[750]">{name(o.locale)}</h3>
                    <p className="text-sm">{t.counts(o.reviewed, o.total)}</p>
                    <p className="text-sm text-mute">{details.length > 0 ? details.join(" · ") : t.allDone}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {pending > 0 ? (
                      <form action={startTranslationAction}>
                        <input type="hidden" name="locale" value={o.locale} />
                        <input type="hidden" name="batch" value={batch} />
                        <SubmitButton className="btn btn-primary" pendingLabel={t.translating} aria-label={t.translateLabel(name(o.locale))}>
                          {t.translate}
                        </SubmitButton>
                      </form>
                    ) : null}
                    <Link href={translationReviewPath(o.locale)} className="btn" aria-label={t.reviewLabel(name(o.locale))}>
                      {t.review}
                    </Link>
                  </div>
                  {pending > 0 ? <p className="text-[0.8125rem] text-mute">{t.translateHint}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
