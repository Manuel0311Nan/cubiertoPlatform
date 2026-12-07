import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { after } from "next/server";
import { es } from "@/i18n/es";
import { saveTranslationReviewAction } from "@/modules/menu/actions";
import { getEnabledLocales, getTranslationBatch, getTranslationReview, runTranslationJobs, syncTranslationJobs, type TranslationRow } from "@/modules/menu/application/translations";
import { SERVICE_PATH } from "@/modules/menu/domain/menu";
import { TRANSLATIONS_PATH, isTranslationLocale, type TranslationLocale } from "@/modules/menu/domain/translation";
import { requirePanel } from "@/modules/tenancy/panel";
import { Alert } from "@/ui/forms/field-error";
import { SubmitButton } from "@/ui/forms/submit-button";
import { SectionHeading, SectionPage } from "@/ui/panel/section-page";

const t = es.menu.translations;

export const metadata: Metadata = { title: t.metaTitle };
// El progreso cambia mientras la IA traduce: nunca de caché.
export const dynamic = "force-dynamic";

type Search = { lote?: string; aviso?: string; n?: string };

const badge: Record<NonNullable<TranslationRow["status"]> | "none", string> = {
  REVIEWED: "bg-[#e6efe9] text-bottle",
  DRAFT_AI: "bg-[#fdf6e3] ring-1 ring-saffron",
  STALE: "bg-tomato-soft text-tomato-ink",
  none: "bg-[#f1ede4] text-mute",
};

function Row({ row, locale }: { row: TranslationRow; locale: TranslationLocale }) {
  const key = row.key;
  const id = (field: string) => `${field}-${row.type}-${row.id}`;
  const status = row.status ?? "none";
  const title = row.type === "MenuItem" ? "text-[1rem] font-[700]" : "text-[1.0625rem] font-[750]";
  return (
    <li className="grid gap-3 border-b border-line py-4 last:border-b-0 md:grid-cols-2 md:gap-6">
      <input type="hidden" name="key" value={key} />
      <div className="flex flex-col gap-1" lang="es">
        <p className="text-xs font-[650] tracking-wide text-mute uppercase">
          {t.kinds[row.type]} · {t.spanish}
        </p>
        <p className={title}>{row.source.name}</p>
        {row.source.description ? <p className="text-sm text-mute">{row.source.description}</p> : null}
        {row.source.priceNote ? <p className="text-sm text-mute">{row.source.priceNote}</p> : null}
        <p>
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-[700] ${badge[status]}`}>{t.status[status]}</span>
        </p>
      </div>
      <div className="flex flex-col gap-2" lang={locale}>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("name")} className="text-sm font-[650]">
            {t.name}
          </label>
          {row.source.keepName ? (
            <>
              <input type="hidden" name={`name:${key}`} value={row.source.name} />
              <p id={id("name")} className="text-sm text-mute">
                {row.source.name} · {t.keepName}
              </p>
            </>
          ) : (
            <input id={id("name")} name={`name:${key}`} type="text" defaultValue={row.fields?.name ?? ""} maxLength={200} autoComplete="off" className="input" />
          )}
        </div>
        {row.source.description ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={id("description")} className="text-sm font-[650]">
              {t.description}
            </label>
            <textarea id={id("description")} name={`description:${key}`} rows={2} maxLength={1000} defaultValue={row.fields?.description ?? ""} className="input min-h-[4.5rem] py-2" />
          </div>
        ) : null}
        {row.source.priceNote ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={id("priceNote")} className="text-sm font-[650]">
              {t.priceNote}
            </label>
            <input id={id("priceNote")} name={`priceNote:${key}`} type="text" maxLength={60} defaultValue={row.fields?.priceNote ?? ""} autoComplete="off" className="input" />
          </div>
        ) : null}
      </div>
    </li>
  );
}

/**
 * MENU-07 · Revisar la traducción de un idioma (vista D12): español a la izquierda y traducción a la
 * derecha, una carta por formulario. Con `?lote=` enseña antes el progreso de "Traducir con IA" y
 * se recarga sola cada 3 s (`<meta http-equiv="refresh">`, también sin JavaScript).
 */
export default async function TranslationReviewPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<Search> }) {
  const panel = await requirePanel();
  if (!panel.modules.includes("MENU")) return <SectionPage section="menu" />;
  if (panel.membership.role !== "OWNER") redirect(SERVICE_PATH);
  const tenantId = panel.membership.tenantId;
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!isTranslationLocale(locale) || !(await getEnabledLocales(tenantId)).includes(locale)) notFound();

  const batch = query.lote ? await getTranslationBatch(tenantId, locale, query.lote) : null;
  // Barrido del panel (AI-05): un reintento que ya toca se lanza al mirar la pantalla.
  if (batch && batch.dueJobIds.length > 0) {
    const due = batch.dueJobIds;
    after(() => runTranslationJobs(tenantId, due));
  }
  if (batch && batch.status !== "RUNNING") await syncTranslationJobs(tenantId);
  const groups = await getTranslationReview(tenantId, locale);
  const language = t.localeNames[locale];
  const failure = batch?.status === "FAILED" ? (batch.error && batch.error in t.failures ? t.failures[batch.error as keyof typeof t.failures] : t.failures.other) : null;
  const saved = query.aviso === "saved" ? Number.parseInt(query.n ?? "", 10) : NaN;

  return (
    <div className="flex flex-col gap-6">
      {batch?.status === "RUNNING" ? <meta httpEquiv="refresh" content="3" /> : null}
      <SectionHeading section="menu" />
      <div className="flex flex-col gap-2">
        <Link href={TRANSLATIONS_PATH} className="link self-start py-2 text-sm">
          ← {t.back}
        </Link>
        <h2 className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">{t.reviewTitle(language)}</h2>
        <p className="max-w-[70ch]">{t.reviewIntro}</p>
        <p className="max-w-[70ch] text-sm text-mute">{t.allergensNote}</p>
      </div>

      {batch?.status === "RUNNING" ? (
        <section aria-labelledby="progress-title" className="flex max-w-[40rem] flex-col gap-2 rounded-2xl border border-line bg-white p-4 md:p-5">
          <h3 id="progress-title" className="text-[1.125rem] font-[750]">
            {t.progressTitle}
          </h3>
          <p role="status">{t.progress(batch.done, batch.total)}</p>
          <progress max={batch.total} value={batch.done} className="w-full accent-[var(--color-bottle)]" aria-label={t.progressTitle} />
          <p className="text-sm text-mute">{t.progressHint}</p>
        </section>
      ) : null}
      {batch?.status === "DONE" ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm">
          {t.doneNotice(batch.done)}
        </p>
      ) : null}
      {failure ? <Alert>{failure}</Alert> : null}
      {Number.isFinite(saved) ? (
        <p role="status" className="rounded-xl border-2 border-bottle bg-[#e6efe9] p-3 text-sm">
          {t.saved(saved)}
        </p>
      ) : null}

      {groups.length === 0 ? <p>{t.emptyMenu}</p> : null}
      {groups.map((group) => (
        <form key={group.menuId} id={`carta-${group.menuId}`} action={saveTranslationReviewAction} className="flex scroll-mt-4 flex-col gap-2 rounded-2xl border border-line bg-white p-4 md:p-5">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="menuId" value={group.menuId} />
          <h3 className="text-[1.25rem] font-[750] tracking-[-0.02em]">{group.menuName}</h3>
          <ul>
            {group.rows.map((row) => (
              <Row key={row.key} row={row} locale={locale} />
            ))}
          </ul>
          <SubmitButton className="btn btn-primary self-start" pendingLabel={es.settings.saving}>
            {t.saveReview(group.menuName)}
          </SubmitButton>
        </form>
      ))}
    </div>
  );
}
