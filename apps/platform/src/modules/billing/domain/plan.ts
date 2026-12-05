import { z } from "zod";
import { MODULE_KEYS, type ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { MONTHLY_KEY_BY_MODULE, PILOT_COUPON, type MonthlyLookupKey, type SetupLookupKey } from "./catalog";

/**
 * BILL-03 · Qué se cobra en el alta, según los módulos que elige el superadmin (05-pagos §3 y §4):
 * - Los tres módulos = pack (BILL-05): un único item `pack_monthly`, nunca los tres sueltos. Lleva
 *   alta `pack_setup` (499 € IVA incluido) o, en el piloto, `pilot_setup` (250 €) con el cupón
 *   `pilot_10`. Las dos incluyen el primer mes: 30 días sin cuota.
 * - La web suelta lleva alta `site_setup` (499 € IVA incluido), que no incluye el primer mes.
 * - Carta o reservas sueltas no tienen alta.
 */

export const checkoutRequestSchema = z.object({
  modules: z
    .array(z.enum(MODULE_KEYS))
    .transform((modules) => MODULE_KEYS.filter((key) => modules.includes(key)))
    .refine((modules) => modules.length > 0, { message: "MODULES_REQUIRED" }),
  pilot: z.boolean(),
});

export type CheckoutRequest = z.output<typeof checkoutRequestSchema>;

export interface CheckoutPlan {
  plan: "PACK" | "MODULES";
  modules: ModuleKeyValue[];
  monthlyKeys: MonthlyLookupKey[];
  setupKey: SetupLookupKey | null;
  /** 30 si el alta incluye el primer mes. */
  trialDays: number | null;
  couponId: string | null;
}

export type CheckoutPlanResult = { ok: true; value: CheckoutPlan } | { ok: false; code: "MODULES_REQUIRED" | "PILOT_NEEDS_PACK" };

/** Días que cubre el alta del pack o del piloto (05-pagos §3, decidido el 19/11/2026). */
export const SETUP_INCLUDED_DAYS = 30;

export function buildCheckoutPlan(request: CheckoutRequest): CheckoutPlanResult {
  const modules = MODULE_KEYS.filter((key) => request.modules.includes(key));
  if (modules.length === 0) return { ok: false, code: "MODULES_REQUIRED" };
  const isPack = modules.length === MODULE_KEYS.length;

  if (request.pilot && !isPack) return { ok: false, code: "PILOT_NEEDS_PACK" };

  if (isPack) {
    return {
      ok: true,
      value: {
        plan: "PACK",
        modules,
        monthlyKeys: ["pack_monthly"],
        setupKey: request.pilot ? "pilot_setup" : "pack_setup",
        trialDays: SETUP_INCLUDED_DAYS,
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
      setupKey: modules.includes("SITE") ? "site_setup" : null,
      trialDays: null,
      couponId: null,
    },
  };
}
