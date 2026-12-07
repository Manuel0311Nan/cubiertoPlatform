/**
 * MENU-07: traducción de la carta. Reglas puras: qué se traduce, cuándo una traducción se ha
 * quedado vieja (`sourceHash`), qué idioma ve el comensal y cómo se aplica la traducción.
 */

/** Idiomas que el OWNER puede activar, además del español (MENU-07). Los mismos que la tarea `menu.translate`. */
export const TRANSLATION_LOCALES = ["en", "fr", "de", "it", "pt"] as const;
export type TranslationLocale = (typeof TRANSLATION_LOCALES)[number];
export type PublicLocale = "es" | TranslationLocale;

/** Pestaña "Idiomas" de la carta (vista D12) y revisión de cada idioma. */
export const TRANSLATIONS_PATH = "/panel/carta/idiomas";
export const translationReviewPath = (locale: TranslationLocale) => `${TRANSLATIONS_PATH}/${locale}`;

export const isTranslationLocale = (value: string): value is TranslationLocale => (TRANSLATION_LOCALES as readonly string[]).includes(value);

export const TRANSLATABLE_TYPES = ["Menu", "MenuSection", "MenuItem"] as const;
export type TranslatableType = (typeof TRANSLATABLE_TYPES)[number];

/** Textos en español de una carta, sección o plato. Solo el plato lleva nota de precio y "no traducir el nombre". */
export interface SourceTexts {
  name: string;
  description: string | null;
  priceNote?: string | null;
  keepName?: boolean;
}

export interface TranslatedFields {
  name: string;
  description?: string;
  priceNote?: string;
}

export type TranslationStatusKey = "DRAFT_AI" | "REVIEWED" | "STALE";

/** "MenuItem:<id>": la clave de un texto en la tarea y en el panel. */
export const entityKey = (type: TranslatableType, id: string) => `${type}:${id}`;

export function parseEntityKey(key: string): { type: TranslatableType; id: string } | null {
  const [type, id, ...rest] = key.split(":");
  if (rest.length > 0 || !id || !(TRANSLATABLE_TYPES as readonly string[]).includes(type ?? "")) return null;
  return { type: type as TranslatableType, id };
}

/**
 * FNV-1a de 32 bits con dos semillas (64 bits en total). No es criptográfico ni hace falta: solo
 * dice si el texto en español ha cambiado. En JavaScript puro porque la carta pública lo usa
 * también en el navegador (sin `node:crypto`).
 */
function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Huella del texto en español al traducir. Si cambia, la traducción pasa a STALE (MENU-07). */
export function sourceHash(texts: SourceTexts): string {
  const canonical = JSON.stringify([texts.name.trim(), texts.description?.trim() || null, texts.priceNote?.trim() || null, Boolean(texts.keepName)]);
  return fnv1a(canonical, 0x811c9dc5) + fnv1a(canonical, 0x050c5d1f);
}

/** El estado que cuenta: una traducción hecha sobre otro texto en español está desactualizada. */
export function effectiveStatus(translation: { status: TranslationStatusKey; sourceHash: string } | null, currentHash: string): TranslationStatusKey | null {
  if (!translation) return null;
  if (translation.sourceHash !== currentHash) return "STALE";
  return translation.status;
}

/** Hace falta traducir (o volver a traducir) este texto: no hay traducción o está desactualizada. */
export function needsTranslation(translation: { status: TranslationStatusKey; sourceHash: string } | null, currentHash: string): boolean {
  const status = effectiveStatus(translation, currentHash);
  return status === null || status === "STALE";
}

/** Lee `Translation.fields` (JSON) sin fiarse de su forma. */
export function readFields(value: unknown): TranslatedFields | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name.trim() === "") return null;
  const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
  return { name: record.name, description: text(record.description), priceNote: text(record.priceNote) };
}

/**
 * Lo que ve el comensal en otro idioma: la traducción solo si está revisada y hecha sobre el texto
 * en español de ahora. Si no, el texto en español (MENU-07). Un campo que falta en la traducción
 * también se queda en español; "no traducir el nombre" deja siempre el nombre original.
 */
export function translate<T extends SourceTexts>(source: T, translation: { fields: TranslatedFields; sourceHash: string } | undefined): T {
  if (!translation || translation.sourceHash !== sourceHash(source)) return source;
  const { fields } = translation;
  return {
    ...source,
    name: source.keepName ? source.name : fields.name,
    description: source.description ? (fields.description ?? source.description) : source.description,
    ...(source.priceNote ? { priceNote: fields.priceNote ?? source.priceNote } : {}),
  };
}

/** Parte la lista en trozos de `size` (la tarea admite 40 textos por llamada). */
export function chunk<T>(list: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < list.length; i += size) parts.push(list.slice(i, i + size));
  return parts;
}

/**
 * Idioma de la carta pública (02-carta-qr §3): el que elige el comensal (`?lang=`) si está
 * publicado; si no elige, el primero de su navegador que esté publicado; si ninguno, español.
 */
export function pickLocale(requested: string | undefined, acceptLanguage: string | null, published: readonly TranslationLocale[]): PublicLocale {
  const available = new Set<string>(["es", ...published]);
  const wanted = requested?.toLowerCase().trim();
  if (wanted && available.has(wanted)) return wanted as PublicLocale;
  if (wanted === "es") return "es";
  const preferences = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { lang: tag.toLowerCase().split("-")[0] ?? "", q: q ? Number(q.slice(2)) : 1 };
    })
    .filter((p) => p.lang !== "" && Number.isFinite(p.q) && p.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { lang } of preferences) if (available.has(lang)) return lang as PublicLocale;
  return "es";
}
