import { sortAllergens, type AllergenKey, type MenuTagKey } from "./allergens";
import { LIMITS, type MenuTypeKey } from "./menu";
import { MAX_PRICES, parsePriceCents, type PriceOption } from "./price";

/**
 * MENU-11: lo que se puede subir para crear la carta desde fotos o un PDF, cómo se parte en
 * llamadas a la IA y cómo se juntan las partes en cartas listas para guardar. Funciones puras.
 */

export const IMPORT_PATH = "/panel/carta/importar";
export const importPath = (importId: string) => `${IMPORT_PATH}/${importId}`;

export const IMPORT_LIMITS = {
  /** Fotos por importación. */
  images: 8,
  /** Páginas de un PDF. */
  pdfPages: 10,
  /** Total subido: el cuerpo de una función de Vercel admite 4,5 MB. */
  totalBytes: 4 * 1024 * 1024,
  /** Importaciones por local y día (hora de Madrid no hace falta: ventana de 24 h). */
  perDay: 5,
  /** Lecturas a la vez. */
  concurrency: 3,
  /** Una importación en marcha más tiempo que esto se da por fallida (la función murió). */
  staleAfterMs: 10 * 60 * 1000,
} as const;

export const PDF_PAGES_PER_PART = 2;

export type ImportMediaType = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
const IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

export interface UploadedFile {
  name: string;
  type: string;
  size: number;
}

export type UploadError = "NO_FILES" | "TOO_MANY_IMAGES" | "MIXED" | "TOO_MANY_PDFS" | "UNSUPPORTED_TYPE" | "TOO_LARGE" | "TOO_MANY_PAGES";

/** Valida lo subido: hasta 8 fotos, o un solo PDF de hasta 10 páginas, sin pasar de 4 MB. */
export function checkUpload(files: readonly UploadedFile[]): UploadError | null {
  const real = files.filter((file) => file.size > 0);
  if (real.length === 0) return "NO_FILES";
  if (real.some((file) => file.type !== "application/pdf" && !IMAGE_TYPES.includes(file.type))) return "UNSUPPORTED_TYPE";
  const pdfs = real.filter((file) => file.type === "application/pdf");
  if (pdfs.length > 0 && pdfs.length < real.length) return "MIXED";
  if (pdfs.length > 1) return "TOO_MANY_PDFS";
  if (pdfs.length === 0 && real.length > IMPORT_LIMITS.images) return "TOO_MANY_IMAGES";
  if (real.reduce((total, file) => total + file.size, 0) > IMPORT_LIMITS.totalBytes) return "TOO_LARGE";
  return null;
}

/**
 * Páginas de un PDF sin librerías: cuenta los objetos `/Type /Page` (no `/Pages`). Basta para
 * partir la lectura; si no encuentra ninguna (PDF comprimido raro), se lee como una sola parte.
 */
export function countPdfPages(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  const matches = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return matches?.length ?? 0;
}

export interface ImportPart {
  fileIndex: number;
  pages?: { from: number; to: number };
}

/** Una parte por foto; un PDF, de 2 en 2 páginas. `pdfPages` 0 = el PDF entero en una parte. */
export function planParts(fileCount: number, pdfPages: number | null): ImportPart[] {
  if (pdfPages === null) return Array.from({ length: fileCount }, (_, fileIndex) => ({ fileIndex }));
  if (pdfPages <= 0) return [{ fileIndex: 0 }];
  const parts: ImportPart[] = [];
  for (let from = 1; from <= pdfPages; from += PDF_PAGES_PER_PART) {
    parts.push({ fileIndex: 0, pages: { from, to: Math.min(pdfPages, from + PDF_PAGES_PER_PART - 1) } });
  }
  return parts;
}

// ─── Juntar lo leído ───────────────────────────────────────────────────────────

/** Lo que devuelve la IA por parte (la forma de `menuImportOutput`, sin depender del módulo de IA). */
export interface ReadPart {
  nothingFound: boolean;
  menus: {
    name: string | null;
    kind: MenuTypeKey;
    setPrice: string | null;
    sections: {
      name: string | null;
      note: string | null;
      items: {
        name: string;
        description: string | null;
        prices: { label: string | null; price: string }[];
        priceNote: string | null;
        tags: MenuTagKey[];
        suggestedAllergens: AllergenKey[];
      }[];
    }[];
  }[];
}

export interface ImportedItem {
  name: string;
  description: string | null;
  prices: PriceOption[];
  priceNote: string | null;
  tags: MenuTagKey[];
  suggestedAllergens: AllergenKey[];
}

export interface ImportedSection {
  name: string;
  description: string | null;
  items: ImportedItem[];
}

export interface ImportedMenu {
  name: string;
  type: MenuTypeKey;
  setPriceCents: number | null;
  sections: ImportedSection[];
}

export interface ImportNames {
  /** "Carta" */
  menu: string;
  /** "Platos" */
  section: string;
}

const clip = (text: string, max: number) => text.trim().slice(0, max).trim();
const clipOrNull = (text: string | null, max: number) => {
  const value = text === null ? "" : clip(text, max);
  return value === "" ? null : value;
};
const key = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/**
 * Precios del plato: los que se entienden pasan a céntimos con el validador del editor (MENU-03).
 * Si ninguno se entiende y no hay nota, el texto leído se guarda como nota ("S/M"): el dueño lo ve
 * al revisar el plato, que nunca se publica sin revisar.
 */
function importPrices(item: ReadPart["menus"][number]["sections"][number]["items"][number]): { prices: PriceOption[]; priceNote: string | null } {
  const prices: PriceOption[] = [];
  const unread: string[] = [];
  for (const option of item.prices) {
    const cents = parsePriceCents(option.price);
    if (cents === null) {
      if (option.price.trim() !== "") unread.push(option.price.trim());
      continue;
    }
    if (prices.length < MAX_PRICES) prices.push({ label: clipOrNull(option.label, LIMITS.priceLabel), priceCents: cents });
  }
  let priceNote = clipOrNull(item.priceNote, LIMITS.priceNote);
  if (priceNote === null && prices.length === 0 && unread.length > 0) priceNote = clip(unread.join(" / "), LIMITS.priceNote);
  return { prices, priceNote };
}

/**
 * Junta las partes en orden. Una carta sin nombre continúa la anterior; con el mismo nombre que
 * una ya leída, se suma a ella. Igual con las secciones dentro de su carta. Quita las secciones y
 * cartas que se quedan sin platos.
 */
export function mergeImportedParts(parts: readonly ReadPart[], names: ImportNames): ImportedMenu[] {
  const menus: ImportedMenu[] = [];
  for (const part of parts) {
    if (part.nothingFound) continue;
    for (const read of part.menus) {
      const readName = clipOrNull(read.name, LIMITS.menuName);
      let menu: ImportedMenu | undefined =
        readName === null ? menus.at(-1) : menus.find((existing) => key(existing.name) === key(readName));
      if (!menu) {
        menu = { name: readName ?? names.menu, type: read.kind, setPriceCents: null, sections: [] };
        menus.push(menu);
      }
      if (read.kind === "SET_MENU") menu.type = "SET_MENU";
      if (menu.setPriceCents === null && read.setPrice) menu.setPriceCents = parsePriceCents(read.setPrice);

      for (const readSection of read.sections) {
        const sectionName = clipOrNull(readSection.name, LIMITS.sectionName);
        let section: ImportedSection | undefined =
          sectionName === null ? menu.sections.at(-1) : menu.sections.find((existing) => key(existing.name) === key(sectionName));
        if (!section) {
          section = { name: sectionName ?? names.section, description: clipOrNull(readSection.note, LIMITS.sectionDescription), items: [] };
          menu.sections.push(section);
        }
        for (const item of readSection.items) {
          const name = clip(item.name, LIMITS.itemName);
          if (name === "") continue;
          section.items.push({
            name,
            description: clipOrNull(item.description, LIMITS.itemDescription),
            ...importPrices(item),
            tags: [...new Set(item.tags)],
            suggestedAllergens: sortAllergens(item.suggestedAllergens),
          });
        }
      }
    }
  }
  for (const menu of menus) {
    menu.sections = menu.sections.filter((section) => section.items.length > 0);
    // Un menú del día sin precio legible se guarda como carta normal: el dueño lo cambia al revisar.
    if (menu.type === "SET_MENU" && menu.setPriceCents === null) menu.type = "A_LA_CARTE";
  }
  return menus.filter((menu) => menu.sections.length > 0);
}

export const countItems = (menus: readonly ImportedMenu[]) =>
  menus.reduce((total, menu) => total + menu.sections.reduce((sum, section) => sum + section.items.length, 0), 0);

/** El estado guardado, con una importación colgada (la función murió) contada como fallida. */
export function effectiveImportStatus(
  status: "RUNNING" | "DONE" | "FAILED",
  createdAt: Date,
  now: Date,
): "RUNNING" | "DONE" | "FAILED" {
  if (status === "RUNNING" && now.getTime() - createdAt.getTime() > IMPORT_LIMITS.staleAfterMs) return "FAILED";
  return status;
}
