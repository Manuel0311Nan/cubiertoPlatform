import type { CartaDictionary } from "@/i18n/carta-locales";
import { es } from "@/i18n/es";
import type { Availability } from "../domain/availability";
import { formatPrice, type PriceOption } from "../domain/price";

const days = es.menu.days.long;

/** [1,2,3,4,5] → "de lunes a viernes"; [6,7] → "sábado y domingo"; [1,3] → "lunes y miércoles". */
export function describeDays(list: readonly number[]): string {
  const sorted = [...new Set(list)].sort((a, b) => a - b);
  if (sorted.length === 7) return "todos los días";
  const consecutive = sorted.length >= 3 && sorted.every((d, i) => i === 0 || d === sorted[i - 1]! + 1);
  if (consecutive) return `de ${days[sorted[0]! - 1]} a ${days[sorted.at(-1)! - 1]}`;
  const names = sorted.map((d) => days[d - 1]!);
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;
}

/** "de lunes a viernes, de 13:00 a 16:00; sábado, de 13:00 a 15:30" */
export function describeAvailability(availability: Availability): string | null {
  if (!availability) return null;
  return availability.map((w) => `${describeDays(w.days)}, de ${w.from} a ${w.to}`).join("; ");
}

/** "9,50 €" o "Copa 3,50 € · Botella 18,00 €". */
export function describePrices(prices: readonly PriceOption[]): string {
  return prices.map((p) => (p.label ? `${p.label} ${formatPrice(p.priceCents)}` : formatPrice(p.priceCents))).join(" · ");
}

/** MENU-07: el horario de una carta en el idioma de la carta pública. */
export function describeAvailabilityIn(availability: Availability, grammar: CartaDictionary["grammar"]): string | null {
  if (!availability) return null;
  const daysText = (list: readonly number[]) => {
    const sorted = [...new Set(list)].sort((a, b) => a - b);
    if (sorted.length === 7) return grammar.everyDay;
    const consecutive = sorted.length >= 3 && sorted.every((d, i) => i === 0 || d === sorted[i - 1]! + 1);
    if (consecutive) return grammar.dayRange(grammar.days[sorted[0]! - 1]!, grammar.days[sorted.at(-1)! - 1]!);
    const names = sorted.map((d) => grammar.days[d - 1]!);
    return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} ${grammar.and} ${names.at(-1)}`;
  };
  return availability.map((w) => grammar.window(daysText(w.days), w.from, w.to)).join("; ");
}
