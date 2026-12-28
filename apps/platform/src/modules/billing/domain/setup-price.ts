import { MODULE_KEYS, type ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { catalogLines, invoiceTotals, vatOf } from "./amounts";
import { VAT_RATE, type SetupLookupKey } from "./catalog";

/**
 * BILL-11 · Alta rebajada o gratis para un local concreto. El superadmin decide el total que paga el
 * local, con IVA; la cuota mensual no cambia. Las cuotas y el piloto tienen sus propias reglas.
 */

export const SETUP_MODES = ["full", "reduced", "free"] as const;
export type SetupMode = (typeof SETUP_MODES)[number];

export type SetupPriceError = "SETUP_INVALID" | "SETUP_NOT_LOWER" | "SETUP_BELOW_MONTH" | "PILOT_NO_DISCOUNT";

/** Alta que lleva lo que contrata: la del pack, la de la web suelta o ninguna. */
export function setupKeyFor(modules: readonly ModuleKeyValue[]): Exclude<SetupLookupKey, "pilot_setup"> | null {
  if (MODULE_KEYS.every((key) => modules.includes(key))) return "pack_setup";
  return modules.includes("SITE") ? "site_setup" : null;
}

/** Precio normal de un alta, con IVA. */
export function fullSetupCents(key: SetupLookupKey): number {
  return invoiceTotals(catalogLines([key])).totalCents;
}

/**
 * Importe sin IVA para que el total con IVA sea `totalCents`. Con el IVA redondeado al céntimo hay
 * totales que no existen (100,00 €): se queda en el céntimo de debajo (99,99 €), nunca por encima.
 */
export function setupUnitCents(totalCents: number): number {
  let unit = Math.ceil((totalCents * 100) / (100 + VAT_RATE.percentage));
  while (unit > 0 && unit + vatOf(unit) > totalCents) unit -= 1;
  return unit;
}

/** Lo que elige el superadmin en el formulario: undefined = alta normal, 0 = gratis, céntimos con IVA = rebajada. */
export function parseSetupChoice(mode: string | null | undefined, euros: string | null | undefined): { ok: true; cents: number | undefined } | { ok: false } {
  if (!mode || mode === "full") return { ok: true, cents: undefined };
  if (mode === "free") return { ok: true, cents: 0 };
  const text = (euros ?? "").trim();
  if (mode !== "reduced" || !/^[1-9]\d{0,3}$/.test(text)) return { ok: false };
  return { ok: true, cents: Number(text) * 100 };
}

export type SetupPrice =
  /** `unitCents` null = el precio del catálogo. */
  | { ok: true; key: SetupLookupKey | null; unitCents: number | null; discount: { totalCents: number; fullCents: number } | null }
  | { ok: false; code: SetupPriceError };

/** Alta a cobrar. Sin alta que cobrar (carta o reservas sueltas), el descuento no aplica y se ignora. */
export function resolveSetupPrice(modules: readonly ModuleKeyValue[], cents: number | undefined): SetupPrice {
  const key = setupKeyFor(modules);
  if (!key || cents === undefined) return { ok: true, key, unitCents: null, discount: null };
  const fullCents = fullSetupCents(key);
  if (cents === 0) return { ok: true, key: null, unitCents: null, discount: { totalCents: 0, fullCents } };
  if (!Number.isInteger(cents) || cents < 0) return { ok: false, code: "SETUP_INVALID" };
  if (cents >= fullCents) return { ok: false, code: "SETUP_NOT_LOWER" };
  // El alta del pack lleva dentro el primer mes: por debajo de esa cuota saldría más barata que gratis.
  if (key === "pack_setup" && cents < invoiceTotals(catalogLines(["pack_monthly"])).totalCents) return { ok: false, code: "SETUP_BELOW_MONTH" };
  const unitCents = setupUnitCents(cents);
  return { ok: true, key, unitCents, discount: { totalCents: unitCents + vatOf(unitCents), fullCents } };
}
