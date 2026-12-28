import { z } from "zod";
import { MODULE_KEYS, type ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { MONTHLY_KEY_BY_MODULE, PILOT_COUPON, type MonthlyLookupKey, type SetupLookupKey } from "./catalog";
import { resolveSetupPrice, type SetupPriceError } from "./setup-price";

/**
 * BILL-03 · Qué se cobra en el alta, según los módulos que elige el superadmin (05-pagos §3 y §4):
 * - Los tres módulos = pack (BILL-05): un único item `pack_monthly`, nunca los tres sueltos. Lleva
 *   alta `pack_setup` (299 € IVA incluido) o, en el piloto, `pilot_setup` (149 €) con el cupón
 *   `pilot_10`. Las dos incluyen el primer mes: 30 días sin cuota.
 * - La web suelta lleva alta `site_setup` (299 € IVA incluido), que no incluye el primer mes.
 * - Carta o reservas sueltas no tienen alta.
 * - El superadmin puede rebajar o quitar el alta a un local (`setupCents`, BILL-11). Rebajada, la del
 *   pack sigue incluyendo el primer mes; gratis no hay mes incluido y la primera cuota se cobra ya.
 */

export const checkoutRequestSchema = z.object({
  modules: z
    .array(z.enum(MODULE_KEYS))
    .transform((modules) => MODULE_KEYS.filter((key) => modules.includes(key)))
    .refine((modules) => modules.length > 0, { message: "MODULES_REQUIRED" }),
  pilot: z.boolean(),
  /** Total del alta con IVA si no es el normal: 0 = gratis. */
  setupCents: z.number().int().min(0).optional(),
  /** Lo que costaba entonces el alta normal, para enseñar el descuento aunque cambie el precio. */
  setupFullCents: z.number().int().min(0).optional(),
});

export type CheckoutRequest = z.output<typeof checkoutRequestSchema>;

export interface CheckoutPlan {
  plan: "PACK" | "MODULES";
  modules: ModuleKeyValue[];
  monthlyKeys: MonthlyLookupKey[];
  setupKey: SetupLookupKey | null;
  /** Importe sin IVA del alta si está rebajada; null = el del catálogo. */
  setupUnitCents: number | null;
  setupDiscount: { totalCents: number; fullCents: number } | null;
  /** 30 si el alta incluye el primer mes. */
  trialDays: number | null;
  couponId: string | null;
}

export type CheckoutPlanResult = { ok: true; value: CheckoutPlan } | { ok: false; code: "MODULES_REQUIRED" | "PILOT_NEEDS_PACK" | SetupPriceError };

/** Días que cubre el alta del pack o del piloto (05-pagos §3, decidido el 19/11/2026). */
export const SETUP_INCLUDED_DAYS = 30;

export function buildCheckoutPlan(request: CheckoutRequest): CheckoutPlanResult {
  const modules = MODULE_KEYS.filter((key) => request.modules.includes(key));
  if (modules.length === 0) return { ok: false, code: "MODULES_REQUIRED" };
  const isPack = modules.length === MODULE_KEYS.length;

  if (request.pilot && !isPack) return { ok: false, code: "PILOT_NEEDS_PACK" };

  if (request.pilot && request.setupCents !== undefined) return { ok: false, code: "PILOT_NO_DISCOUNT" };
  const setup = resolveSetupPrice(modules, request.setupCents);
  if (!setup.ok) return setup;
  const price = { setupUnitCents: setup.unitCents, setupDiscount: setup.discount };

  if (isPack) {
    return {
      ok: true,
      value: {
        plan: "PACK",
        modules,
        monthlyKeys: ["pack_monthly"],
        setupKey: request.pilot ? "pilot_setup" : setup.key,
        ...price,
        trialDays: setup.key ? SETUP_INCLUDED_DAYS : null,
        couponId: request.pilot ? PILOT_COUPON.id : null,
      },
    };
  }

  return {
    ok: true,
    value: {
      plan: "MODULES",
      modules,
      monthlyKeys: modules.map((module) => MONTHLY_KEY_BY_MODULE[module]),
      setupKey: setup.key,
      ...price,
      trialDays: null,
      couponId: null,
    },
  };
}
