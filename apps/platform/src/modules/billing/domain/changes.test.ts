import { describe, expect, test } from "vitest";
import {
  currentModules,
  keysAfterRemovals,
  monthlyCentsFor,
  monthlyKeysFor,
  nextPeriodModules,
  planAddModule,
  planRemoveModule,
  removalIsDue,
  type PlanState,
} from "./changes";
import { itemsAfterChanges, subscriptionItemChanges } from "./item-changes";

const now = new Date("2027-03-10T08:00:00Z");
const periodEnd = new Date("2027-03-15T10:00:00Z");
const HOUR = 3_600_000;

function state(overrides: Partial<PlanState> = {}): PlanState {
  return {
    status: "active",
    cancelAtPeriodEnd: false,
    currentPeriodEnd: periodEnd,
    stripeModules: ["MENU", "RESERVATIONS"],
    pending: [],
    courtesy: [],
    ...overrides,
  };
}

describe("BILL-05 · pack automático", () => {
  test("BILL-05: tres módulos son un único item pack_monthly; nunca los tres sueltos", () => {
    expect(monthlyKeysFor(["RESERVATIONS", "SITE", "MENU"])).toEqual(["pack_monthly"]);
    expect(monthlyKeysFor(["RESERVATIONS", "MENU"])).toEqual(["menu_monthly", "reservations_monthly"]);
    expect(monthlyCentsFor(["SITE", "MENU", "RESERVATIONS"])).toBe(7900);
    expect(monthlyCentsFor(["MENU", "RESERVATIONS"])).toBe(6800);
  });

  test("BILL-05: quitar uno del pack deja los dos que quedan a precio suelto", () => {
    expect(keysAfterRemovals(["SITE", "MENU", "RESERVATIONS"], ["SITE"])).toEqual(["menu_monthly", "reservations_monthly"]);
    expect(keysAfterRemovals(["SITE", "MENU", "RESERVATIONS"], ["SITE", "MENU"])).toEqual(["reservations_monthly"]);
  });
});

describe("BILL-04 · añadir un módulo", () => {
  test("BILL-04: añadir el tercer módulo convierte el plan en pack", () => {
    const plan = planAddModule(state({ stripeModules: ["SITE", "MENU"] }), "RESERVATIONS", now);
    expect(plan).toEqual({
      ok: true,
      kind: "ADD",
      stripeKeys: ["pack_monthly"],
      modules: ["SITE", "MENU", "RESERVATIONS"],
      monthlyCents: 7900,
      becomesPack: true,
    });
  });

  test("BILL-04: añadir un segundo módulo suma su cuota suelta", () => {
    expect(planAddModule(state({ stripeModules: ["MENU"] }), "RESERVATIONS", now)).toMatchObject({
      ok: true,
      kind: "ADD",
      stripeKeys: ["menu_monthly", "reservations_monthly"],
      monthlyCents: 6800,
      becomesPack: false,
    });
  });

  test("BILL-04: la web no se contrata sola desde el panel, se pide", () => {
    expect(planAddModule(state(), "SITE", now)).toEqual({ ok: false, code: "SITE_BY_REQUEST" });
  });

  test("BILL-04: sin pagar al día o con la baja de todo pedida, no se añade nada", () => {
    expect(planAddModule(state({ status: "past_due" }), "SITE", now)).toEqual({ ok: false, code: "PAYMENT_PENDING" });
    expect(planAddModule(state({ cancelAtPeriodEnd: true }), "SITE", now)).toEqual({ ok: false, code: "PLAN_ENDING" });
    expect(planAddModule(state({ status: "trialing", stripeModules: ["MENU"] }), "RESERVATIONS", now)).toMatchObject({ ok: true });
  });

  test("BILL-04: un módulo que ya tiene, o que tiene de cortesía, no se vuelve a añadir", () => {
    expect(planAddModule(state(), "MENU", now)).toEqual({ ok: false, code: "ALREADY_ACTIVE" });
    expect(planAddModule(state({ stripeModules: ["MENU"], courtesy: ["RESERVATIONS"] }), "RESERVATIONS", now)).toEqual({
      ok: false,
      code: "COURTESY",
    });
  });

  test("BILL-06: añadir un módulo con baja programada es deshacer la baja", () => {
    const pending = [{ module: "MENU" as const, effectiveAt: periodEnd, applied: true }];
    expect(planAddModule(state({ stripeModules: ["RESERVATIONS"], pending }), "MENU", now)).toEqual({
      ok: true,
      kind: "UNDO_REMOVAL",
      modules: ["MENU", "RESERVATIONS"],
      monthlyCents: 6800,
      reAdd: true,
    });
  });
});

describe("BILL-06 · quitar un módulo y bajas", () => {
  test("BILL-06: quitar es al final del periodo pagado y dice la cuota nueva", () => {
    expect(planRemoveModule(state({ stripeModules: ["SITE", "MENU", "RESERVATIONS"] }), "SITE", now)).toEqual({
      ok: true,
      kind: "REMOVE",
      effectiveAt: periodEnd,
      remaining: ["MENU", "RESERVATIONS"],
      monthlyCents: 6800,
      leavesPack: true,
    });
  });

  test("BILL-06: quitar el último módulo es la baja de todo", () => {
    expect(planRemoveModule(state({ stripeModules: ["MENU"] }), "MENU", now)).toEqual({ ok: true, kind: "CANCEL_ALL", effectiveAt: periodEnd });
    const pending = [{ module: "MENU" as const, effectiveAt: periodEnd, applied: false }];
    expect(planRemoveModule(state({ pending }), "RESERVATIONS", now)).toMatchObject({ kind: "CANCEL_ALL" });
  });

  test("BILL-06: no se quita dos veces ni lo que no se paga", () => {
    const pending = [{ module: "MENU" as const, effectiveAt: periodEnd, applied: false }];
    expect(planRemoveModule(state({ pending }), "MENU", now)).toEqual({ ok: false, code: "ALREADY_SCHEDULED" });
    expect(planRemoveModule(state(), "SITE", now)).toEqual({ ok: false, code: "NOT_ACTIVE" });
    expect(planRemoveModule(state({ cancelAtPeriodEnd: true }), "MENU", now)).toEqual({ ok: false, code: "PLAN_ENDING" });
  });

  test("BILL-06: hasta la fecha, un módulo ya quitado en Stripe sigue en uso", () => {
    const pending = [{ module: "SITE" as const, effectiveAt: periodEnd, applied: true }];
    const s = state({ pending });
    expect(currentModules(s, now)).toEqual(["SITE", "MENU", "RESERVATIONS"]);
    expect(nextPeriodModules(s, now)).toEqual(["MENU", "RESERVATIONS"]);
    expect(currentModules(s, new Date(periodEnd.getTime() + 1))).toEqual(["MENU", "RESERVATIONS"]);
  });

  test("BILL-06: la baja se quita en Stripe en las 48 h previas al fin del periodo", () => {
    expect(removalIsDue(periodEnd, new Date(periodEnd.getTime() - 49 * HOUR))).toBe(false);
    expect(removalIsDue(periodEnd, new Date(periodEnd.getTime() - 47 * HOUR))).toBe(true);
    expect(removalIsDue(periodEnd, new Date(periodEnd.getTime() + HOUR))).toBe(true);
  });
});

describe("BILL-04 a BILL-06 · items de Stripe", () => {
  test("quita lo que sobra, añade lo que falta y no toca lo que no es una cuota", () => {
    const current = [
      { stripeItemId: "si_menu", lookupKey: "menu_monthly", unitAmountCents: 2400, quantity: 1 },
      { stripeItemId: "si_res", lookupKey: "reservations_monthly", unitAmountCents: 4400, quantity: 1 },
      { stripeItemId: "si_other", lookupKey: null, unitAmountCents: 100, quantity: 1 },
    ];
    expect(subscriptionItemChanges(current, ["pack_monthly"])).toEqual({ remove: ["si_menu", "si_res"], add: ["pack_monthly"] });
    expect(subscriptionItemChanges(current, ["menu_monthly", "reservations_monthly"])).toEqual({ remove: [], add: [] });
    expect(itemsAfterChanges(current, ["pack_monthly"], () => "si_pack")).toEqual([
      { stripeItemId: "si_other", lookupKey: null, unitAmountCents: 100, quantity: 1 },
      { stripeItemId: "si_pack", lookupKey: "pack_monthly", unitAmountCents: 7900, quantity: 1 },
    ]);
  });
});
