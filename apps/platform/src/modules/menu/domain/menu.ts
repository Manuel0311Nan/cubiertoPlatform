import { z } from "zod";
import { ALLERGENS, MENU_TAGS, sortAllergens, type AllergenKey, type MenuTagKey } from "./allergens";
import { availabilityWindowSchema, type Availability } from "./availability";
import { MAX_PRICES, parsePriceCents, type PriceOption } from "./price";

/**
 * MENU-02, MENU-03, MENU-05, MENU-06: lo que se puede escribir en el editor de la carta.
 * Funciones puras: las usan las acciones (servidor) y los formularios (navegador).
 */

/** Carta del panel. Aquí y no en las acciones: un archivo "use server" solo exporta funciones. */
export const MENU_PATH = "/panel/carta";
export const menuPath = (menuId: string) => `${MENU_PATH}/${menuId}`;
/** MENU-04: pantalla de agotados para el personal (y el OWNER) durante el servicio. */
export const SERVICE_PATH = `${MENU_PATH}/servicio`;
/** MENU-08: códigos QR del local (vista D13). */
export const QR_PATH = `${MENU_PATH}/qr`;

export const MENU_TYPES = ["A_LA_CARTE", "SET_MENU"] as const;
export type MenuTypeKey = (typeof MENU_TYPES)[number];

export const LIMITS = {
  menuName: 60,
  menuDescription: 200,
  sectionName: 60,
  sectionDescription: 120,
  itemName: 120,
  itemDescription: 300,
  priceLabel: 30,
  priceNote: 60,
  availabilityWindows: 3,
} as const;

/** Campo de texto opcional: vacío = null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value));

// ─── Carta ─────────────────────────────────────────────────────────────────────

export interface MenuFormValues {
  name: string;
  description: string;
  type: string;
  setPrice: string;
  /** "always" o "windows" */
  schedule: string;
  windows: { days: string[]; from: string; to: string }[];
}

export interface MenuInput {
  name: string;
  description: string | null;
  type: MenuTypeKey;
  setPriceCents: number | null;
  availability: Availability;
}

export type MenuField = "name" | "description" | "setPrice" | "windows";
export type MenuFormErrors = Partial<Record<MenuField, string>> & { windowRows?: number[] };

export function parseMenuForm(values: MenuFormValues): { ok: true; data: MenuInput } | { ok: false; errors: MenuFormErrors } {
  const errors: MenuFormErrors = {};
  const name = z.string().trim().min(1).max(LIMITS.menuName).safeParse(values.name);
  if (!name.success) errors.name = "REQUIRED";
  const description = optionalText(LIMITS.menuDescription).safeParse(values.description);
  if (!description.success) errors.description = "TOO_LONG";
  const type: MenuTypeKey = values.type === "SET_MENU" ? "SET_MENU" : "A_LA_CARTE";

  let setPriceCents: number | null = null;
  if (type === "SET_MENU") {
    setPriceCents = parsePriceCents(values.setPrice);
    if (setPriceCents === null) errors.setPrice = values.setPrice.trim() === "" ? "REQUIRED" : "INVALID";
  }

  let availability: Availability = null;
  if (values.schedule === "windows") {
    const filled = values.windows
      .map((w, index) => ({ ...w, index }))
      .filter((w) => w.days.length > 0 || w.from !== "" || w.to !== "");
    const bad: number[] = [];
    const parsed = filled.flatMap((w) => {
      const result = availabilityWindowSchema.safeParse({ days: w.days.map(Number), from: w.from, to: w.to });
      if (!result.success) {
        bad.push(w.index);
        return [];
      }
      return [{ ...result.data, days: [...new Set(result.data.days)].sort() }];
    });
    if (filled.length === 0) errors.windows = "REQUIRED";
    else if (bad.length > 0) {
      errors.windows = "INVALID";
      errors.windowRows = bad;
    } else availability = parsed;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, data: { name: name.data!, description: description.data ?? null, type, setPriceCents, availability } };
}

export function menuFormValues(menu?: { name: string; description: string | null; type: MenuTypeKey; setPriceCents: number | null; availability: Availability }): MenuFormValues {
  const windows = Array.from({ length: LIMITS.availabilityWindows }, (_, i) => {
    const w = menu?.availability?.[i];
    return w ? { days: w.days.map(String), from: w.from, to: w.to } : { days: [], from: "", to: "" };
  });
  return {
    name: menu?.name ?? "",
    description: menu?.description ?? "",
    type: menu?.type ?? "A_LA_CARTE",
    setPrice: menu?.setPriceCents != null ? (menu.setPriceCents / 100).toFixed(2).replace(".", ",") : "",
    schedule: menu?.availability ? "windows" : "always",
    windows,
  };
}

// ─── Sección ───────────────────────────────────────────────────────────────────

export const sectionInputSchema = z.object({
  name: z.string().trim().min(1).max(LIMITS.sectionName),
  description: optionalText(LIMITS.sectionDescription),
});
export type SectionInput = z.output<typeof sectionInputSchema>;

// ─── Plato ─────────────────────────────────────────────────────────────────────

/** MENU-03: foto del plato en 4:3, de 1.200 px, y otra de 480 px para la carta en el móvil. */
export const DISH_PHOTO = { maxSide: 1200, aspect: 4 / 3, variants: [480] } as const;
export const DISH_PHOTO_SMALL = 480;

export interface ItemFormValues {
  name: string;
  description: string;
  prices: { label: string; price: string }[];
  priceNote: string;
  allergens: string[];
  mayContain: string[];
  tags: string[];
  soldOut: boolean;
  /** MENU-05: "Este plato no contiene ninguno de los 14 alérgenos" */
  noAllergensConfirmed: boolean;
  /** MENU-03: clave de la foto actual o recién subida; "" = sin foto. */
  imageKey: string;
  /** MENU-07: el nombre no se traduce ("Pulpo a feira"). */
  keepName: boolean;
}

export interface ItemInput {
  name: string;
  description: string | null;
  prices: PriceOption[];
  priceNote: string | null;
  allergens: AllergenKey[];
  mayContain: AllergenKey[];
  tags: MenuTagKey[];
  isAvailable: boolean;
  /** MENU-03: clave de la foto en el almacén (nunca la URL). Sin el campo, no se toca. */
  imageKey?: string | null;
  /** MENU-07. Sin el campo, no se toca. */
  keepName?: boolean;
}

export type ItemField = "name" | "description" | "prices" | "priceNote" | "allergens" | "photo";
export type ItemFormErrors = Partial<Record<ItemField, string>> & {
  /** Filas de precio con error, por índice: "PRICE_INVALID" | "LABEL_REQUIRED" */
  priceRows?: Record<number, string>;
};

const isAllergen = (value: string): value is AllergenKey => (ALLERGENS as readonly string[]).includes(value);
const isTag = (value: string): value is MenuTagKey => (MENU_TAGS as readonly string[]).includes(value);

/**
 * MENU-03 y MENU-05. En una carta normal, un plato lleva al menos un precio o una nota
 * ("según mercado"); en un menú del día el precio es el del menú. Con varios precios, cada uno
 * lleva su etiqueta ("Copa", "Botella"). Sin ningún alérgeno marcado hay que confirmarlo.
 */
export function parseItemForm(values: ItemFormValues, menuType: MenuTypeKey): { ok: true; data: ItemInput } | { ok: false; errors: ItemFormErrors } {
  const errors: ItemFormErrors = {};
  const name = z.string().trim().min(1).max(LIMITS.itemName).safeParse(values.name);
  if (!name.success) errors.name = values.name.trim() === "" ? "REQUIRED" : "TOO_LONG";
  const description = optionalText(LIMITS.itemDescription).safeParse(values.description);
  if (!description.success) errors.description = "TOO_LONG";
  const priceNote = optionalText(LIMITS.priceNote).safeParse(values.priceNote);
  if (!priceNote.success) errors.priceNote = "TOO_LONG";

  const rows = values.prices.slice(0, MAX_PRICES).filter((row) => row.label.trim() !== "" || row.price.trim() !== "");
  const priceRows: Record<number, string> = {};
  const prices: PriceOption[] = [];
  rows.forEach((row, index) => {
    const label = row.label.trim();
    const cents = parsePriceCents(row.price);
    if (cents === null) priceRows[index] = "PRICE_INVALID";
    else if (rows.length > 1 && label === "") priceRows[index] = "LABEL_REQUIRED";
    else if (label.length > LIMITS.priceLabel) priceRows[index] = "LABEL_TOO_LONG";
    else prices.push({ label: label === "" ? null : label, priceCents: cents });
  });
  if (Object.keys(priceRows).length > 0) {
    errors.prices = "INVALID";
    errors.priceRows = priceRows;
  } else if (menuType === "A_LA_CARTE" && prices.length === 0 && !(priceNote.success && priceNote.data)) {
    errors.prices = "REQUIRED";
  }

  const allergens = sortAllergens(values.allergens.filter(isAllergen));
  const mayContain = sortAllergens(values.mayContain.filter(isAllergen)).filter((a) => !allergens.includes(a));
  if (allergens.length === 0 && !values.noAllergensConfirmed) errors.allergens = "CONFIRM_NONE";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      name: name.data!,
      description: description.data ?? null,
      prices,
      priceNote: priceNote.data ?? null,
      allergens,
      mayContain,
      tags: [...new Set(values.tags.filter(isTag))],
      isAvailable: !values.soldOut,
      imageKey: values.imageKey.trim() === "" ? null : values.imageKey.trim(),
      keepName: values.keepName,
    },
  };
}

export function itemFormValues(item?: ItemInput & { needsReview?: boolean }): ItemFormValues {
  return {
    name: item?.name ?? "",
    description: item?.description ?? "",
    prices: item && item.prices.length > 0 ? item.prices.map((p) => ({ label: p.label ?? "", price: (p.priceCents / 100).toFixed(2).replace(".", ",") })) : [{ label: "", price: "" }],
    priceNote: item?.priceNote ?? "",
    allergens: item?.allergens ?? [],
    mayContain: item?.mayContain ?? [],
    tags: item?.tags ?? [],
    soldOut: item ? !item.isAvailable : false,
    // Un plato ya guardado sin alérgenos ya se confirmó al guardarlo; uno importado (MENU-11), no.
    noAllergensConfirmed: item && !item.needsReview ? item.allergens.length === 0 : false,
    imageKey: item?.imageKey ?? "",
    keepName: item?.keepName ?? false,
  };
}
