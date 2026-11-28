/** Formato de precios para el navegador (sin Zod: va en la carta pública, MENU-01). */

/** Un precio con su etiqueta opcional ("Copa", "Media ración"). */
export interface PriceOption {
  label: string | null;
  priceCents: number;
}

const formatter = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1250 → "12,50 €" (MENU-01). */
export function formatPrice(cents: number): string {
  return formatter.format(cents / 100);
}

