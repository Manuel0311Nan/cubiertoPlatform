import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";

/**
 * BILL-01 · Catálogo de Stripe (05-pagos.md §3). Fuente de verdad del código: el seed
 * (`pnpm stripe:seed`) lo crea en Stripe y la app busca los precios por `lookup_key`, nunca por id,
 * para que los mismos nombres valgan en modo prueba y en modo real.
 *
 * Importes sin IVA, en céntimos (CLAUDE.md §6.7). El IVA lo añade el tipo `IVA 21 %` exclusivo.
 * Sin imports de Next ni de Prisma: lo usa también el script del seed.
 */

export const MONTHLY_LOOKUP_KEYS = ["menu_monthly", "reservations_monthly", "site_monthly", "pack_monthly"] as const;
export type MonthlyLookupKey = (typeof MONTHLY_LOOKUP_KEYS)[number];

export const SETUP_LOOKUP_KEYS = ["site_setup", "pack_setup", "pilot_setup"] as const;
export type SetupLookupKey = (typeof SETUP_LOOKUP_KEYS)[number];

export type LookupKey = MonthlyLookupKey | SetupLookupKey;

export interface CatalogProduct {
  /** Id propio del producto en Stripe (Stripe admite ids elegidos): el seed lo busca por él. */
  productId: string;
  /** Lo que sale en la factura como concepto. */
  name: string;
}

export interface CatalogPrice {
  lookupKey: LookupKey;
  productId: string;
  unitAmountCents: number;
  /** null = pago único (alta), que Checkout cobra solo en la primera factura. */
  interval: "month" | null;
}

export const CATALOG_PRODUCTS: readonly CatalogProduct[] = [
  { productId: "cubierto_menu", name: "Carta digital con QR" },
  { productId: "cubierto_reservations", name: "Reservas" },
  { productId: "cubierto_site", name: "Web + mantenimiento" },
  { productId: "cubierto_pack", name: "Pack completo (web, carta y reservas)" },
  { productId: "cubierto_site_setup", name: "Alta de la web" },
  { productId: "cubierto_pack_setup", name: "Alta del pack completo (incluye el primer mes)" },
  { productId: "cubierto_pilot_setup", name: "Alta del piloto, pack completo (incluye el primer mes)" },
];

export const CATALOG_PRICES: readonly CatalogPrice[] = [
  { lookupKey: "menu_monthly", productId: "cubierto_menu", unitAmountCents: 2400, interval: "month" },
  { lookupKey: "reservations_monthly", productId: "cubierto_reservations", unitAmountCents: 4400, interval: "month" },
  { lookupKey: "site_monthly", productId: "cubierto_site", unitAmountCents: 3900, interval: "month" },
  { lookupKey: "pack_monthly", productId: "cubierto_pack", unitAmountCents: 7900, interval: "month" },
  // 299 € IVA incluido = 247,11 € + 51,89 € de IVA (05-pagos §3).
  { lookupKey: "site_setup", productId: "cubierto_site_setup", unitAmountCents: 24711, interval: null },
  { lookupKey: "pack_setup", productId: "cubierto_pack_setup", unitAmountCents: 24711, interval: null },
  // 149 € IVA incluido = 123,14 € + 25,86 € de IVA. Para 199 €: 16446 (164,46 € + 34,54 €).
  { lookupKey: "pilot_setup", productId: "cubierto_pilot_setup", unitAmountCents: 12314, interval: null },
];

/** Tipo de impuesto único del MVP (05-pagos §4): IVA 21 % exclusivo, península y Baleares. */
export const VAT_RATE = {
  key: "iva_21",
  displayName: "IVA",
  percentage: 21,
  jurisdiction: "ES",
  description: "IVA 21 % (España peninsular y Baleares)",
} as const;

/** BILL-11: 10 % en la cuota del pack durante 12 meses desde el alta del piloto. Nunca en el alta. */
export const PILOT_COUPON = {
  id: "pilot_10",
  name: "Piloto: 10 % el primer año",
  percentOff: 10,
  durationInMonths: 12,
  appliesToProductIds: ["cubierto_pack"],
} as const;

/** BILL-07: el portal se busca por esta marca en sus metadatos. */
export const PORTAL_CONFIGURATION_KEY = "cubierto_portal_v1";

/** Módulo que activa cada cuota. `pack_monthly` activa los tres (BILL-05). */
export const MODULES_BY_MONTHLY_KEY: Readonly<Record<MonthlyLookupKey, readonly ModuleKeyValue[]>> = {
  menu_monthly: ["MENU"],
  reservations_monthly: ["RESERVATIONS"],
  site_monthly: ["SITE"],
  pack_monthly: ["SITE", "MENU", "RESERVATIONS"],
};

export const MONTHLY_KEY_BY_MODULE: Readonly<Record<ModuleKeyValue, MonthlyLookupKey>> = {
  MENU: "menu_monthly",
  RESERVATIONS: "reservations_monthly",
  SITE: "site_monthly",
};

export function isMonthlyLookupKey(value: string): value is MonthlyLookupKey {
  return (MONTHLY_LOOKUP_KEYS as readonly string[]).includes(value);
}

export function catalogPrice(lookupKey: LookupKey): CatalogPrice {
  const price = CATALOG_PRICES.find((p) => p.lookupKey === lookupKey);
  if (!price) throw new Error(`Precio sin catálogo: ${lookupKey}`);
  return price;
}
