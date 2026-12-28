import { describe, expect, test } from "vitest";
import { catalogLines, invoiceTotals, vatOf } from "./amounts";
import { buildCheckoutPlan } from "./plan";
import { parseSetupChoice, setupUnitCents } from "./setup-price";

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
      setupUnitCents: null,
      setupDiscount: null,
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

describe("BILL-11 · alta rebajada o gratis", () => {
  const PACK = ["SITE", "MENU", "RESERVATIONS"] as const;
  const build = (modules: readonly ("SITE" | "MENU" | "RESERVATIONS")[], setupCents: number, pilot = false) =>
    buildCheckoutPlan({ modules: [...modules], pilot, setupCents });

  test("BILL-11: 199 € son 164,46 € + IVA; el alta rebajada del pack sigue incluyendo el primer mes", () => {
    expect(build(PACK, 19900)).toMatchObject({
      value: { setupKey: "pack_setup", setupUnitCents: 16446, setupDiscount: { totalCents: 19900, fullCents: 29900 }, trialDays: 30, monthlyKeys: ["pack_monthly"] },
    });
    expect(build(["SITE"], 19900)).toMatchObject({ value: { setupKey: "site_setup", setupUnitCents: 16446, trialDays: null } });
  });

  test("BILL-11: con el alta gratis no hay mes incluido: la primera cuota se cobra ya", () => {
    expect(build(PACK, 0)).toMatchObject({ value: { setupKey: null, trialDays: null, monthlyKeys: ["pack_monthly"], setupDiscount: { totalCents: 0 } } });
  });

  test("BILL-11: no sube el alta, no baja del primer mes del pack y no se junta con el piloto; sin alta, se ignora", () => {
    expect(build(["SITE"], 29900)).toEqual({ ok: false, code: "SETUP_NOT_LOWER" });
    expect(build(PACK, 9500)).toEqual({ ok: false, code: "SETUP_BELOW_MONTH" });
    expect(build(["SITE"], 9500)).toMatchObject({ ok: true });
    expect(build(PACK, 19900, true)).toEqual({ ok: false, code: "PILOT_NO_DISCOUNT" });
    expect(build(["MENU"], 19900)).toMatchObject({ value: { setupKey: null, setupDiscount: null } });
  });

  test("BILL-11: ningún total en euros cobra de más; como mucho, un céntimo de menos", () => {
    for (let euros = 1; euros < 299; euros += 1) {
      const unit = setupUnitCents(euros * 100);
      expect(euros * 100 - (unit + vatOf(unit))).toBeGreaterThanOrEqual(0);
      expect(euros * 100 - (unit + vatOf(unit))).toBeLessThanOrEqual(1);
    }
  });

  test("BILL-11: el importe del formulario son euros enteros", () => {
    expect(parseSetupChoice("reduced", " 199 ")).toEqual({ ok: true, cents: 19900 });
    expect(parseSetupChoice("free", "")).toEqual({ ok: true, cents: 0 });
    expect(parseSetupChoice(null, "199")).toEqual({ ok: true, cents: undefined });
    for (const bad of ["", "0", "-5", "199,50", "abc"]) expect(parseSetupChoice("reduced", bad)).toEqual({ ok: false });
  });
});

describe("BILL-03 · importes de las facturas (IVA 21 % exclusivo)", () => {
  const total = (...args: Parameters<typeof catalogLines>) => invoiceTotals(catalogLines(...args)).totalCents;

  test("BILL-03: la primera factura del pack suma 299,00 € y la del piloto 149,00 €", () => {
    expect(invoiceTotals(catalogLines(["pack_setup"]))).toEqual({ subtotalCents: 24711, discountCents: 0, taxCents: 5189, totalCents: 29900 });
    expect(invoiceTotals(catalogLines(["pilot_setup"], { pilotDiscount: true }))).toEqual({
      subtotalCents: 12314,
      discountCents: 0,
      taxCents: 2586,
      totalCents: 14900,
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

  test("BILL-03: la primera factura de la web suelta es 299,00 € + 47,19 € = 346,19 €", () => {
    expect(total(["site_monthly", "site_setup"])).toBe(34619);
    expect(total(["site_monthly"])).toBe(4719);
  });

  test("BILL-11: el cupón del piloto nunca descuenta el alta", () => {
    expect(total(["pilot_setup", "pack_monthly"], { pilotDiscount: true })).toBe(14900 + 8603);
  });
});
