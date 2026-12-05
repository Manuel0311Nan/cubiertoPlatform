import { describe, expect, test } from "vitest";
import { CATALOG_PRICES, CATALOG_PRODUCTS } from "../domain/catalog";
import { seedStripeCatalog, type SeedStripe } from "./seed-catalog";

type Row = Record<string, unknown> & { id: string };

/** Stripe en memoria: lo justo para el seed. */
function fakeStripe() {
  const state = { taxRates: [] as Row[], products: new Map<string, Row>(), prices: [] as Row[], coupons: new Map<string, Row>(), portals: [] as Row[] };
  let n = 0;
  const id = (prefix: string) => `${prefix}_${++n}`;
  const missing = () => Object.assign(new Error("No such object"), { code: "resource_missing" });
  const stripe: SeedStripe = {
    taxRates: {
      list: async () => ({ data: state.taxRates as never }),
      create: async (p) => {
        const row = { id: id("txr"), ...p };
        state.taxRates.push(row);
        return row;
      },
    },
    products: {
      retrieve: async (pid) => {
        const row = state.products.get(pid);
        if (!row) throw missing();
        return row as never;
      },
      create: async (p) => {
        const row = { active: true, ...p } as unknown as Row;
        state.products.set(row.id, row);
        return row;
      },
      update: async (pid, p) => {
        const row = { ...state.products.get(pid)!, ...p };
        state.products.set(pid, row);
        return row;
      },
    },
    prices: {
      list: async ({ lookup_keys }) => ({
        data: state.prices.filter((p) => p.active && lookup_keys.includes(p.lookup_key as string)) as never,
      }),
      create: async (p) => {
        if (p.transfer_lookup_key) for (const old of state.prices) if (old.lookup_key === p.lookup_key) old.lookup_key = null;
        const row = { id: id("price"), active: true, ...p, recurring: p.recurring ?? null } as unknown as Row;
        state.prices.push(row);
        return row;
      },
    },
    coupons: {
      retrieve: async (cid) => {
        const row = state.coupons.get(cid);
        if (!row) throw missing();
        return row as never;
      },
      create: async (p) => {
        const row = p as unknown as Row;
        state.coupons.set(row.id, row);
        return row;
      },
    },
    billingPortal: {
      configurations: {
        list: async () => ({ data: state.portals as never }),
        create: async (p) => {
          const row = { id: id("bpc"), ...p };
          state.portals.push(row);
          return row;
        },
      },
    },
  };
  return { stripe, state };
}

describe("BILL-01 · catálogo en Stripe", () => {
  test("BILL-01: el seed dos veces deja el mismo catálogo", async () => {
    const { stripe, state } = fakeStripe();
    const first = await seedStripeCatalog(stripe);
    expect(first.every((line) => line.action === "created")).toBe(true);
    const snapshot = JSON.stringify(state, (_k, v) => (v instanceof Map ? [...v.entries()] : v));

    const second = await seedStripeCatalog(stripe);
    expect(second.every((line) => line.action === "unchanged")).toBe(true);
    expect(JSON.stringify(state, (_k, v) => (v instanceof Map ? [...v.entries()] : v))).toBe(snapshot);

    expect(state.products.size).toBe(CATALOG_PRODUCTS.length);
    expect(state.prices).toHaveLength(CATALOG_PRICES.length);
    expect(state.taxRates).toEqual([expect.objectContaining({ percentage: 21, inclusive: false, jurisdiction: "ES" })]);
    expect(state.coupons.get("pilot_10")).toMatchObject({ percent_off: 10, duration: "repeating", duration_in_months: 12 });
  });

  test("BILL-01: el alta del pack es 412,40 € sin IVA, pago único, y las cuotas son mensuales", async () => {
    const { stripe, state } = fakeStripe();
    await seedStripeCatalog(stripe);
    expect(state.prices.find((p) => p.lookup_key === "pack_setup")).toMatchObject({ unit_amount: 41240, recurring: null, tax_behavior: "exclusive" });
    expect(state.prices.find((p) => p.lookup_key === "pack_monthly")).toMatchObject({ unit_amount: 7900, recurring: { interval: "month" } });
  });

  test("BILL-01: un precio distinto no se edita: se crea otro con la misma lookup_key", async () => {
    const { stripe, state } = fakeStripe();
    await seedStripeCatalog(stripe);
    const old = state.prices.find((p) => p.lookup_key === "menu_monthly")!;
    old.unit_amount = 2000;
    const lines = await seedStripeCatalog(stripe);
    expect(lines.find((l) => l.key === "menu_monthly")?.action).toBe("updated");
    expect(state.prices.filter((p) => p.lookup_key === "menu_monthly")).toEqual([expect.objectContaining({ unit_amount: 2400 })]);
    expect(old.lookup_key).toBeNull();
  });

  test("BILL-07: el portal deja cambiar pago, datos fiscales y darse de baja a final de periodo, pero no cambiar de plan", async () => {
    const { stripe, state } = fakeStripe();
    await seedStripeCatalog(stripe);
    expect(state.portals[0]).toMatchObject({
      features: {
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: false },
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
      },
    });
  });
});
