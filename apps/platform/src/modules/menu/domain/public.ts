import { ALLERGENS, isSafeFor, type AllergenKey, type MenuTagKey } from "./allergens";
import type { Availability } from "./availability";
import type { MenuTypeKey } from "./menu";
import type { PriceOption } from "./price-format";
import { entityKey, translate, type PublicLocale, type TranslatedFields, type TranslationLocale } from "./translation";

/**
 * MENU-01, MENU-05, MENU-06: lo que ve el comensal. Datos serializables (van al navegador para
 * filtrar sin recargar) y funciones puras para elegir y filtrar.
 */

/** Carta pública: `app.<dominio>/c/<slug>` (decidido el 28/11/2026). */
export const publicMenuPath = (slug: string) => `/c/${slug}`;

export interface PublicItem {
  id: string;
  name: string;
  description: string | null;
  prices: PriceOption[];
  priceNote: string | null;
  allergens: AllergenKey[];
  mayContain: AllergenKey[];
  tags: MenuTagKey[];
  isAvailable: boolean;
  /** MENU-03: foto en 480 px y en 1.200 px (4:3), o null. */
  photo: { small: string; large: string } | null;
  /** MENU-07: el nombre no se traduce. */
  keepName: boolean;
}

export interface PublicSection {
  id: string;
  name: string;
  description: string | null;
  items: PublicItem[];
}

export interface PublicMenu {
  id: string;
  name: string;
  description: string | null;
  type: MenuTypeKey;
  setPriceCents: number | null;
  availability: Availability;
  sections: PublicSection[];
}

export interface PublicMenuData {
  venueName: string;
  timezone: string;
  allergenNoticeExtra: string | null;
  menus: PublicMenu[];
  /** MENU-07: traducciones revisadas de los idiomas activados. */
  translations: {
    locales: TranslationLocale[];
    byLocale: Partial<Record<TranslationLocale, Record<string, { fields: TranslatedFields; sourceHash: string }>>>;
  };
}

/**
 * MENU-07: la carta en otro idioma. Cada texto revisado y al día sale traducido; el resto, en
 * español. Devuelve también si ha quedado algún plato sin traducir (la página lo avisa).
 */
export function localizeMenus(data: Pick<PublicMenuData, "menus" | "translations">, locale: PublicLocale): { menus: PublicMenu[]; partial: boolean } {
  if (locale === "es") return { menus: data.menus, partial: false };
  const table = data.translations.byLocale[locale] ?? {};
  let partial = false;
  const menus = data.menus.map((menu) => {
    const translatedMenu = translate({ name: menu.name, description: menu.description }, table[entityKey("Menu", menu.id)]);
    return {
      ...menu,
      ...translatedMenu,
      sections: menu.sections.map((section) => ({
        ...section,
        ...translate({ name: section.name, description: section.description }, table[entityKey("MenuSection", section.id)]),
        items: section.items.map((item) => {
          const translation = table[entityKey("MenuItem", item.id)];
          const translated = translate(item, translation);
          if (translated === item && !item.keepName) partial = true;
          return translated;
        }),
      })),
    };
  });
  return { menus, partial };
}

/** "Croquetas Jamón" ≈ "croquetas jamon": sin mayúsculas ni tildes. */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function matchesSearch(item: Pick<PublicItem, "name" | "description">, query: string): boolean {
  const q = normalizeSearch(query);
  if (q === "") return true;
  return q.split(/\s+/).every((word) => normalizeSearch(`${item.name} ${item.description ?? ""}`).includes(word));
}

/** `?sin=GLUTEN&sin=MILK` → alérgenos válidos, sin repetir y en el orden oficial. */
export function parseAvoid(values: readonly string[]): AllergenKey[] {
  const wanted = new Set(values.flatMap((v) => v.split(",")).map((v) => v.trim().toUpperCase()));
  return ALLERGENS.filter((a) => wanted.has(a));
}

/**
 * MENU-05 y buscador: secciones con los platos que se pueden mostrar. Las que se quedan vacías
 * desaparecen. Devuelve también cuántos platos se han ocultado.
 */
export function filterSections(sections: readonly PublicSection[], avoid: readonly AllergenKey[], query: string): { sections: PublicSection[]; hidden: number } {
  let hidden = 0;
  const visible = sections.flatMap((section) => {
    const items = section.items.filter((item) => isSafeFor(item, avoid) && matchesSearch(item, query));
    hidden += section.items.length - items.length;
    return items.length > 0 ? [{ ...section, items }] : [];
  });
  return { sections: visible, hidden };
}
