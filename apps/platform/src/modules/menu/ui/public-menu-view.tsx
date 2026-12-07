"use client";

import { useEffect, useMemo, useState } from "react";
import { createContext, useContext } from "react";
import { CARTA_DICTIONARIES, type CartaDictionary } from "@/i18n/carta-locales";
import { ALLERGENS, type AllergenKey } from "../domain/allergens";
import { formatPrice } from "../domain/price-format";
import { filterSections, type PublicItem, type PublicMenu } from "../domain/public";
import type { PublicLocale } from "../domain/translation";

/** MENU-07: los textos fijos y los nombres oficiales de los alérgenos van en el idioma de la carta. */
const Dictionary = createContext<CartaDictionary>(CARTA_DICTIONARIES.es);
/** Los dos que más se buscan, a la vista; el resto, en "Más alérgenos" (vista M3). */
const QUICK: readonly AllergenKey[] = ["GLUTEN", "MILK"];

export interface LaterMenu {
  menu: PublicMenu;
  /** "de lunes a viernes, de 13:00 a 16:00" */
  when: string;
}

function list(values: string[], and: string): string {
  return values.length <= 1 ? (values[0] ?? "") : `${values.slice(0, -1).join(", ")} ${and} ${values.at(-1)}`;
}

function Prices({ item, setMenu }: { item: PublicItem; setMenu: boolean }) {
  const t = useContext(Dictionary).publicMenu;
  const struck = item.isAvailable ? "" : "line-through opacity-70";
  if (item.prices.length === 0) return item.priceNote ? <p className={`shrink-0 text-right ${struck}`}>{item.priceNote}</p> : null;
  return (
    <p className={`shrink-0 text-right font-[700] tabular-nums ${struck}`}>
      {item.prices.map((p, i) => (
        <span key={i} className="block whitespace-nowrap">
          {p.label ? <span className="font-[500]">{p.label} </span> : null}
          {setMenu ? t.supplement(formatPrice(p.priceCents)) : formatPrice(p.priceCents)}
        </span>
      ))}
      {item.priceNote ? <span className="block text-sm font-[500]">{item.priceNote}</span> : null}
    </p>
  );
}

/** MENU-03: la foto del plato, ya reducida (480 px, 4:3). Las de arriba se cargan al momento; el resto, al acercarse. */
function Photo({ photo, eager }: { photo: NonNullable<PublicItem["photo"]>; eager: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- ya reducida en R2 (media); next/image la volvería a procesar y a cobrar
    <img
      src={photo.small}
      alt=""
      width={480}
      height={360}
      loading={eager ? undefined : "lazy"}
      decoding="async"
      className="aspect-[4/3] w-28 shrink-0 rounded-xl bg-[var(--carta-chip)] object-cover md:w-36"
    />
  );
}

function Item({ item, setMenu, eager }: { item: PublicItem; setMenu: boolean; eager: boolean }) {
  const d = useContext(Dictionary);
  const t = d.publicMenu;
  const names = d.allergens;
  const allergenNames = item.allergens.map((a) => names[a]);
  const body = (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="flex items-start justify-between gap-4">
        <h4 className={`text-[1.0625rem] leading-snug font-[700] ${item.isAvailable ? "" : "line-through opacity-70"}`}>{item.name}</h4>
        <Prices item={item} setMenu={setMenu} />
      </div>
      {item.isAvailable ? null : <p className="text-sm font-[700] text-[var(--carta-sold-out)]">{t.soldOut}</p>}
      {item.description ? <p className="text-[var(--carta-mute)]">{item.description}</p> : null}
      {allergenNames.length > 0 ? (
        <ul aria-label={t.allergens(allergenNames.join(", "))} className="flex flex-wrap gap-1.5">
          {allergenNames.map((name) => (
            <li key={name} className="rounded-full bg-[var(--carta-chip)] px-2.5 py-0.5 text-sm font-[600]">
              {name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--carta-mute)]">{t.noAllergens}</p>
      )}
      {item.mayContain.length > 0 ? (
        <p className="text-sm text-[var(--carta-mute)]">{t.mayContain(list(item.mayContain.map((a) => d.grammar.lower(names[a])), d.grammar.and))}</p>
      ) : null}
      {item.tags.length > 0 ? <p className="text-sm font-[600] text-[var(--carta-mute)]">{item.tags.map((tag) => d.tags[tag]).join(" · ")}</p> : null}
    </div>
  );
  return (
    <li className="flex gap-3 border-b border-[var(--carta-line)] py-4 last:border-b-0">
      {item.photo ? <Photo photo={item.photo} eager={eager} /> : null}
      {body}
    </li>
  );
}

function MenuBlock({ menu, avoid, query, showName, headingLevel, first }: { menu: PublicMenu; avoid: AllergenKey[]; query: string; showName: boolean; headingLevel: 2 | 3; first: boolean }) {
  const { sections } = filterSections(menu.sections, avoid, query);
  const setMenu = menu.type === "SET_MENU";
  const Title = headingLevel === 2 ? "h2" : "h3";
  if (sections.length === 0 && !setMenu) return null;

  const body = sections.map((section, sectionIndex) => (
    <section key={section.id} id={`seccion-${section.id}`} aria-labelledby={`titulo-${section.id}`} className="scroll-mt-20">
      <h3 id={`titulo-${section.id}`} className={setMenu ? "mt-3 text-[1.0625rem] font-[750]" : "text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]"}>
        {section.name}
      </h3>
      {section.description ? <p className="text-[var(--carta-mute)]">{section.description}</p> : null}
      <ul className={setMenu ? "" : "grid gap-x-10 xl:grid-cols-2"}>
        {section.items.map((item, itemIndex) => (
          <Item key={item.id} item={item} setMenu={setMenu} eager={first && sectionIndex === 0 && itemIndex < 3} />
        ))}
      </ul>
    </section>
  ));

  if (setMenu) {
    return (
      <section id={`carta-${menu.id}`} aria-labelledby={`carta-titulo-${menu.id}`} className="scroll-mt-20 rounded-2xl bg-[var(--carta-highlight)] p-4 md:p-5">
        <div className="flex items-start justify-between gap-4">
          <Title id={`carta-titulo-${menu.id}`} className="text-[1.5rem] leading-tight font-[750] tracking-[-0.02em]">
            {menu.name}
          </Title>
          {menu.setPriceCents !== null ? <p className="text-[1.375rem] font-[750] tabular-nums">{formatPrice(menu.setPriceCents)}</p> : null}
        </div>
        {menu.description ? <p className="mt-1 text-[var(--carta-mute)]">{menu.description}</p> : null}
        {body}
      </section>
    );
  }
  return (
    <div id={`carta-${menu.id}`} className="flex scroll-mt-20 flex-col gap-6">
      {showName ? (
        <Title className="text-[1.75rem] leading-tight font-[750] tracking-[-0.03em]">{menu.name}</Title>
      ) : null}
      {menu.description ? <p className="text-[var(--carta-mute)]">{menu.description}</p> : null}
      {body}
    </div>
  );
}

/**
 * MENU-01, MENU-05, MENU-06 (vistas M3, M4 y D2): la carta del comensal con buscador y filtro
 * "Sin…". Los filtros son un formulario GET: sin JavaScript se aplican con "Aplicar" y el servidor
 * ya pinta la carta filtrada; con JavaScript se aplican al momento y la dirección se actualiza.
 */
export function PublicMenuView({
  menus,
  later,
  tableToken,
  initialAvoid,
  initialQuery,
  locale = "es",
}: {
  menus: PublicMenu[];
  later: LaterMenu[];
  tableToken: string | null;
  initialAvoid: AllergenKey[];
  initialQuery: string;
  /** MENU-07 */
  locale?: PublicLocale;
}) {
  const d = CARTA_DICTIONARIES[locale];
  const t = d.publicMenu;
  const names = d.allergens;
  const [avoid, setAvoid] = useState<AllergenKey[]>(initialAvoid);
  const [query, setQuery] = useState(initialQuery);
  const [enhanced, setEnhanced] = useState(false);
  useEffect(() => setEnhanced(true), []);

  // La dirección refleja los filtros: recargar o compartir el enlace mantiene lo elegido.
  useEffect(() => {
    if (!enhanced) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("sin");
    params.delete("q");
    for (const a of avoid) params.append("sin", a);
    if (query.trim()) params.set("q", query.trim());
    const search = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
  }, [avoid, query, enhanced]);

  const toggle = (allergen: AllergenKey, on: boolean) =>
    setAvoid((current) => ALLERGENS.filter((a) => (a === allergen ? on : current.includes(a))));

  const hidden = useMemo(() => menus.reduce((total, menu) => total + filterSections(menu.sections, avoid, query).hidden, 0), [menus, avoid, query]);
  const navEntries = useMemo(
    () =>
      menus.flatMap((menu) => {
        if (menu.type === "SET_MENU") return [{ href: `#carta-${menu.id}`, label: menu.name }];
        return filterSections(menu.sections, avoid, query).sections.map((s) => ({ href: `#seccion-${s.id}`, label: s.name }));
      }),
    [menus, avoid, query],
  );
  const filtering = avoid.length > 0 || query.trim() !== "";
  const visibleCount = menus.reduce((total, menu) => total + filterSections(menu.sections, avoid, query).sections.reduce((n, s) => n + s.items.length, 0), 0);
  const avoidText = list(
    avoid.map((a) => d.grammar.lower(names[a])),
    d.grammar.and,
  );

  const chip = (allergen: AllergenKey) => (
    <label
      key={allergen}
      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-[var(--carta-ink)]/40 bg-white px-3.5 font-[600] has-[:checked]:border-[var(--carta-ink)] has-[:checked]:bg-[var(--carta-ink)] has-[:checked]:text-[var(--carta-bg)] has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--carta-accent)]"
    >
      <input type="checkbox" name="sin" value={allergen} checked={avoid.includes(allergen)} onChange={(e) => toggle(allergen, e.target.checked)} className="sr-only" />
      {t.avoid(names[allergen])}
    </label>
  );

  if (menus.length === 0 && later.length === 0) return <p className="py-6">{t.empty}</p>;

  return (
    <Dictionary value={d}>
    <div className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-10">
      {navEntries.length > 1 ? (
        <nav
          aria-label={t.sectionsNav}
          className="sticky top-0 z-10 -mx-4 border-b border-[var(--carta-line)] bg-[var(--carta-bg)] px-4 md:-mx-6 md:px-6 lg:top-4 lg:mx-0 lg:self-start lg:border-b-0 lg:px-0 lg:pt-4"
        >
          <ul className="flex gap-1 overflow-x-auto py-1 lg:flex-col lg:overflow-visible">
            {navEntries.map((entry) => (
              <li key={entry.href}>
                <a href={entry.href} className="inline-flex min-h-11 items-center rounded-lg px-2.5 font-[650] whitespace-nowrap underline-offset-4 hover:underline lg:whitespace-normal">
                  {entry.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        <div aria-hidden="true" className="hidden lg:block" />
      )}
      <div className="min-w-0">

      <form method="get" role="search" aria-label={t.filtersTitle} className="flex flex-col gap-3 pt-4" onSubmit={(e) => enhanced && e.preventDefault()}>
        {tableToken ? <input type="hidden" name="t" value={tableToken} /> : null}
        {locale !== "es" ? <input type="hidden" name="lang" value={locale} /> : null}
        <div className="flex flex-col gap-1">
          <label htmlFor="carta-buscar" className="text-sm font-[650]">
            {t.search}
          </label>
          <input
            id="carta-buscar"
            name="q"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            enterKeyHint="search"
            autoComplete="off"
            className="min-h-12 rounded-xl border-2 border-[var(--carta-ink)]/50 bg-white px-3.5 text-base focus-visible:border-[var(--carta-ink)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--carta-accent)]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {QUICK.map(chip)}
          <details className="group open:basis-full">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full border border-[var(--carta-ink)]/40 bg-white px-3.5 font-[600] [&::-webkit-details-marker]:hidden">
              {t.moreAllergens}
              {avoid.some((a) => !QUICK.includes(a)) ? ` (${avoid.filter((a) => !QUICK.includes(a)).length})` : ""}
              <span aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none">
                ▾
              </span>
            </summary>
            <fieldset className="mt-2 rounded-2xl border border-[var(--carta-line)] bg-white p-3">
              <legend className="sr-only">{t.hideWith}</legend>
              <p aria-hidden="true" className="mb-1 font-[750]">
                {t.hideWith}
              </p>
              <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                {ALLERGENS.filter((a) => !QUICK.includes(a)).map((allergen) => (
                  <label key={allergen} className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      name="sin"
                      value={allergen}
                      checked={avoid.includes(allergen)}
                      onChange={(e) => toggle(allergen, e.target.checked)}
                      className="size-5 accent-[var(--carta-ink)]"
                    />
                    {names[allergen]}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-sm text-[var(--carta-mute)]">{t.allergenSource}</p>
            </fieldset>
          </details>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {enhanced ? null : (
            <button type="submit" className="min-h-11 rounded-full bg-[var(--carta-ink)] px-4 font-[700] text-[var(--carta-bg)]">
              {t.apply}
            </button>
          )}
          {filtering ? (
            enhanced ? (
              <button
                type="button"
                className="min-h-11 font-[650] underline underline-offset-4"
                onClick={() => {
                  setAvoid([]);
                  setQuery("");
                }}
              >
                {t.clear}
              </button>
            ) : (
              <a href={clearHref(tableToken, locale)} className="inline-flex min-h-11 items-center font-[650] underline underline-offset-4">
                {t.clear}
              </a>
            )
          ) : null}
        </div>
        <p role="status" className="min-h-5 text-sm">
          {hidden > 0 && avoid.length > 0 ? `${t.hiding(hidden, avoidText)} ${t.severeAllergy}` : hidden > 0 ? t.hidingSearch(hidden) : ""}
        </p>
      </form>

      <div className="flex flex-col gap-8 pt-2 pb-6">
        {filtering && visibleCount === 0 ? <p className="font-[650]">{t.nothing}</p> : null}
        {menus.map((menu, index) => (
          <MenuBlock key={menu.id} menu={menu} avoid={avoid} query={query} showName={menus.length > 1} headingLevel={2} first={index === 0} />
        ))}
        {later.length > 0 ? (
          <section aria-labelledby="otras-cartas" className="flex flex-col gap-3">
            <h2 id="otras-cartas" className="text-[1.25rem] font-[750]">
              {t.laterTitle}
            </h2>
            {later.map(({ menu, when }) => (
              <details key={menu.id} className="group rounded-2xl border border-[var(--carta-line)] bg-white">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-[650] [&::-webkit-details-marker]:hidden">
                  {t.laterSummary(menu.name, when)}
                  <span aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none">
                    ▾
                  </span>
                </summary>
                <div className="px-4 pb-4">
                  <MenuBlock menu={menu} avoid={avoid} query={query} showName={false} headingLevel={3} first={false} />
                </div>
              </details>
            ))}
          </section>
        ) : null}
      </div>
      </div>
    </div>
    </Dictionary>
  );
}

/** "Quitar filtros" sin JavaScript: conserva la mesa y el idioma. */
function clearHref(tableToken: string | null, locale: PublicLocale): string {
  const params = new URLSearchParams();
  if (tableToken) params.set("t", tableToken);
  if (locale !== "es") params.set("lang", locale);
  const search = params.toString();
  return search ? `?${search}` : "?";
}
