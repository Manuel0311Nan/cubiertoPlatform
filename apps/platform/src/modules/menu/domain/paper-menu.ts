import { menuPath } from "./menu";
import type { PriceOption } from "./price-format";
import { slugifyFileName } from "./qr";

/**
 * MENU-10 · Carta en papel. En la Comunidad de Madrid el local debe tener siempre la carta y los
 * precios en papel; el QR es opcional para el cliente. Sale de los mismos datos que la carta
 * pública (getPublicMenuData): un precio cambiado en el panel sale igual en el QR y en el PDF.
 */

export const PAPER_FORMATS = ["a4", "a5"] as const;
export type PaperFormat = (typeof PAPER_FORMATS)[number];

export const paperMenuPath = (menuId: string, format: PaperFormat) => `${menuPath(menuId)}/imprimir?formato=${format}`;

/** `casa-brezo-carta-menu-del-dia-a5.pdf` */
export function paperMenuFileName(slug: string, menuName: string, format: PaperFormat): string {
  return `${slugifyFileName(slug)}-carta-${slugifyFileName(menuName) || "carta"}-${format}.pdf`;
}

/** ["Gluten", "Huevo", "Leche"] → "Gluten, Huevo y Leche". */
export function joinList(values: readonly string[]): string {
  return values.length <= 1 ? (values[0] ?? "") : `${values.slice(0, -1).join(", ")} y ${values.at(-1)}`;
}

/** "4 de diciembre de 2026", en la zona del local (CLAUDE.md §6.7: fechas en UTC, se muestran en la del local). */
export function printedOn(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone }).format(now);
}

type Priced = { prices: readonly PriceOption[]; priceNote: string | null };

/** MENU-10: ¿cambia lo que dice el papel sobre el precio de un plato? (importes, etiquetas o nota) */
export function itemPricesChanged(before: Priced, after: Priced): boolean {
  if (before.priceNote !== after.priceNote || before.prices.length !== after.prices.length) return true;
  return before.prices.some((p, i) => p.priceCents !== after.prices[i]!.priceCents || p.label !== after.prices[i]!.label);
}
