import { z } from "zod";

/**
 * MENU-03: precios escritos como en España ("12,5", "12,50", "12.50", "1.250,00") y guardados
 * en céntimos (CLAUDE.md §6.7). Con IVA incluido (MENU-01).
 */

/** Hasta 10.000 €: más es casi seguro un error al escribir. */
export const MAX_PRICE_CENTS = 1_000_000;

/** "12,5" → 1250; null si no es un precio válido. */
export function parsePriceCents(input: string): number | null {
  let text = input.trim().replace(/\s|€/g, "");
  if (text === "") return null;
  const lastComma = text.lastIndexOf(",");
  const lastDot = text.lastIndexOf(".");
  // El último separador con 1 o 2 cifras detrás es el decimal; el resto, separadores de miles.
  const decimalAt = Math.max(lastComma, lastDot);
  if (decimalAt !== -1 && text.length - decimalAt - 1 <= 2) {
    const integer = text.slice(0, decimalAt).replace(/[.,]/g, "");
    text = `${integer}.${text.slice(decimalAt + 1)}`;
  } else {
    text = text.replace(/[.,]/g, "");
  }
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [integer, decimals = ""] = text.split(".");
  const cents = Number(integer) * 100 + Number(decimals.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= MAX_PRICE_CENTS ? cents : null;
}

const formatter = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1250 → "12,50 €" (MENU-01). */
export function formatPrice(cents: number): string {
  return formatter.format(cents / 100);
}

/** 1250 → "12,50": lo que se pone en el campo al editar. */
export function priceInputValue(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/** Un precio con su etiqueta opcional ("Copa", "Media ración"). */
export interface PriceOption {
  label: string | null;
  priceCents: number;
}

export const MAX_PRICES = 4;

/** Para leer `MenuItem.prices` (JSON) con seguridad. */
export const priceOptionsSchema = z
  .array(z.object({ label: z.string().nullable(), priceCents: z.number().int().min(0).max(MAX_PRICE_CENTS) }))
  .max(MAX_PRICES);

export function readPrices(value: unknown): PriceOption[] {
  const parsed = priceOptionsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}
