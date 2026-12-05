import { describe, expect, test } from "vitest";
import { catalogLines, invoiceTotals } from "./amounts";
import { buildCheckoutPlan } from "./plan";

function plan(modules: ("SITE" | "MENU" | "RESERVATIONS")[], pilot = false) {
  const result = buildCheckoutPlan({ modules, pilot });
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

describe("BILL-03 · qué se cobra en el alta", () => {
  test("BILL-05: los tres módulos son un único item pack_monthly, con alta que incluye el primer mes", () => {
    expect(plan(["RESERVATIONS", "MENU", "SITE"])).toEqual({
      plan: "PACK",
      modules: ["SITE", "MENU", "RESERVATIONS"],
      monthlyKeys: ["pack_monthly"],
      setupKey: "pack_setup",
      trialDays: 30,
      couponId: null,
    });
  });

  test("BILL-03: el piloto lleva pilot_setup y el cupón pilot_10; solo con el pack", () => {
    expect(plan(["SITE", "MENU", "RESERVATIONS"], true)).toMatchObject({ setupKey: "pilot_setup", couponId: "pilot_10", trialDays: 30 });
    expect(buildCheckoutPlan({ modules: ["MENU"], pilot: true })).toEqual({ ok: false, code: "PILOT_NEEDS_PACK" });
  });

  test("BILL-03: la web suelta lleva su alta; carta y reservas sueltas no tienen alta", () => {
    expect(plan(["SITE", "MENU"])).toMatchObject({ plan: "MODULES", monthlyKeys: ["site_monthly", "menu_monthly"], setupKey: "site_setup", trialDays: null });
    expect(plan(["MENU", "RESERVATIONS"])).toMatchObject({ monthlyKeys: ["menu_monthly", "reservations_monthly"], setupKey: null });
    expect(buildCheckoutPlan({ modules: [], pilot: false })).toEqual({ ok: false, code: "MODULES_REQUIRED" });
  });
});

describe("BILL-03 · importes de las facturas (IVA 21 % exclusivo)", () => {
  const total = (...args: Parameters<typeof catalogLines>) => invoiceTotals(catalogLines(...args)).totalCents;

  test("BILL-03: la primera factura del pack suma 499,00 € y la del piloto 250,00 €", () => {
    expect(invoiceTotals(catalogLines(["pack_setup"]))).toEqual({ subtotalCents: 41240, discountCents: 0, taxCents: 8660, totalCents: 49900 });
    expect(invoiceTotals(catalogLines(["pilot_setup"], { pilotDiscount: true }))).toEqual({
      subtotalCents: 20661,
      discountCents: 0,
      taxCents: 4339,
      totalCents: 25000,
    });
  });

  test("BILL-03: la segunda factura es de 95,59 € en el pack y 86,03 € en el piloto; la del mes 13 del piloto, 95,59 €", () => {
    expect(total(["pack_monthly"])).toBe(9559);
    expect(invoiceTotals(catalogLines(["pack_monthly"], { pilotDiscount: true }))).toEqual({
      subtotalCents: 7900,
      discountCents: 790,
      taxCents: 1493,
      totalCents: 8603,
    });
    expect(total(["pack_monthly"], { pilotDiscount: false })).toBe(9559);
  });

  test("BILL-03: la primera factura de la web suelta es 499,00 € + 47,19 € = 546,19 €", () => {
    expect(total(["site_monthly", "site_setup"])).toBe(54619);
    expect(total(["site_monthly"])).toBe(4719);
  });

  test("BILL-11: el cupón del piloto nunca descuenta el alta", () => {
    expect(total(["pilot_setup", "pack_monthly"], { pilotDiscount: true })).toBe(25000 + 8603);
  });
});
