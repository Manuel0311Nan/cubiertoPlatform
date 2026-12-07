import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import { CARTA_DICTIONARIES, LANGUAGE_NAMES } from "@/i18n/carta-locales";
import { getPublicMenuData, getTableForToken, resolvePublicMenuTenant } from "@/modules/menu/application/public-menu";
import { menuCacheTag } from "@/modules/menu/domain/cache";
import { splitByAvailability } from "@/modules/menu/domain/availability";
import { localizeMenus, parseAvoid } from "@/modules/menu/domain/public";
import { pickLocale, type PublicLocale } from "@/modules/menu/domain/translation";
import { describeAvailabilityIn } from "@/modules/menu/ui/format";
import { PublicMenuView } from "@/modules/menu/ui/public-menu-view";

type Params = { slug: string };
type Search = { t?: string; sin?: string | string[]; q?: string; lang?: string };

/**
 * Caché (02-carta-qr §3): la carta se lee de la base de datos una vez y se guarda hasta que el
 * panel la cambia (`revalidateTag("tenant:<id>:menu")`, MENU-03). El local del slug, 5 minutos.
 * La página en sí se pinta en cada visita: depende de la hora (MENU-06) y de la mesa del QR.
 */
const tenantForSlug = (slug: string) => unstable_cache(() => resolvePublicMenuTenant(slug), ["public-menu-tenant", slug], { revalidate: 300 })();
const menuData = (tenantId: string) =>
  unstable_cache(() => getPublicMenuData(tenantId), ["public-menu", tenantId], { tags: [menuCacheTag(tenantId)], revalidate: 3600 })();

/** Tema por defecto de la carta (diseño §2, "cada local"). Los colores de cada local están pendientes de decidir. */
const theme = {
  "--carta-bg": "#FBFAF6",
  "--carta-ink": "#2B2118",
  "--carta-mute": "#5E5246",
  "--carta-line": "#E6DDCC",
  "--carta-chip": "#F1E8D6",
  "--carta-highlight": "#F5E9D2",
  "--carta-accent": "#C8553D",
  "--carta-sold-out": "#A8321F",
} as CSSProperties;

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await tenantForSlug(slug);
  if (!tenant) return {};
  const t = CARTA_DICTIONARIES.es.publicMenu;
  const { translations } = await menuData(tenant.tenantId);
  return {
    title: t.metaTitle(tenant.name),
    description: t.metaDescription(tenant.name),
    // MENU-07: cada idioma publicado tiene su dirección (`?lang=`), para buscadores.
    alternates:
      translations.locales.length > 0
        ? { languages: Object.fromEntries([["es", `/c/${slug}`], ...translations.locales.map((locale) => [locale, `/c/${slug}?lang=${locale}`])]) }
        : undefined,
    // La carta de un local es pública y le interesa que la encuentren (el panel no se indexa).
    robots: { index: true, follow: true },
  };
}

/** MENU-01, MENU-05, MENU-06 · `app.<dominio>/c/<slug>`: la carta que se abre con el QR. Sin sesión ni cookies. */
export default async function PublicMenuPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Search> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const tenant = await tenantForSlug(slug);
  if (!tenant) notFound();

  const [data, table, headerList] = await Promise.all([menuData(tenant.tenantId), getTableForToken(tenant.tenantId, query.t), headers()]);
  // MENU-07: el idioma que elige el comensal o, si no elige, el de su navegador si está publicado.
  const locale = pickLocale(typeof query.lang === "string" ? query.lang : undefined, headerList.get("accept-language"), data.translations.locales);
  const d = CARTA_DICTIONARIES[locale];
  const t = d.publicMenu;
  const localized = localizeMenus(data, locale);
  const { now, later } = splitByAvailability(localized.menus, new Date(), data.timezone);
  const avoid = parseAvoid(([] as string[]).concat(query.sin ?? []));
  const languageHref = (target: PublicLocale) => {
    const params = new URLSearchParams();
    if (table && query.t) params.set("t", query.t);
    params.set("lang", target);
    return `?${params.toString()}`;
  };

  return (
    <div style={theme} lang={locale} className="min-h-dvh bg-[var(--carta-bg)] text-[1.0625rem] text-[var(--carta-ink)]">
      <div className="mx-auto flex max-w-3xl flex-col px-4 md:px-6 lg:max-w-6xl">
        <header className="pt-6 pb-2">
          <h1 className="text-[2rem] leading-[1.05] font-[750] tracking-[-0.03em]">{data.venueName || tenant.name}</h1>
          {table ? <p className="mt-1 font-[600] text-[var(--carta-mute)]">{t.table(table)}</p> : null}
          {data.translations.locales.length > 0 ? (
            <nav aria-label={t.languages} className="mt-3">
              <ul className="flex flex-wrap gap-1.5">
                {(["es", ...data.translations.locales] as const).map((target) => (
                  <li key={target}>
                    <Link
                      href={languageHref(target)}
                      lang={target}
                      hrefLang={target}
                      aria-current={target === locale ? "true" : undefined}
                      prefetch={false}
                      className="inline-flex min-h-11 items-center rounded-full border border-[var(--carta-ink)]/40 bg-white px-3.5 font-[600] aria-[current]:border-[var(--carta-ink)] aria-[current]:bg-[var(--carta-ink)] aria-[current]:text-[var(--carta-bg)]"
                    >
                      {LANGUAGE_NAMES[target]}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          {localized.partial ? <p className="mt-2 text-sm text-[var(--carta-mute)]">{t.translatedNotice}</p> : null}
        </header>
        <main>
          <PublicMenuView
            menus={now}
            later={later.map((menu) => ({ menu, when: describeAvailabilityIn(menu.availability, d.grammar) ?? "" }))}
            tableToken={table ? (query.t ?? null) : null}
            initialAvoid={avoid}
            initialQuery={typeof query.q === "string" ? query.q.slice(0, 80) : ""}
            locale={locale}
          />
        </main>
        <footer className="flex flex-col gap-2 border-t border-[var(--carta-line)] py-6 text-[0.9375rem]">
          <p className="font-[650]">{t.notice}</p>
          {data.allergenNoticeExtra ? <p>{data.allergenNoticeExtra}</p> : null}
          <p className="text-[var(--carta-mute)]">{t.vat}</p>
          <p className="text-sm text-[var(--carta-mute)]">{t.madeWith}</p>
        </footer>
      </div>
    </div>
  );
}
