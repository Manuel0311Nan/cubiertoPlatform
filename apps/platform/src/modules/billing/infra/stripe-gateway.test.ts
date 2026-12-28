import type Stripe from "stripe";
import { describe, expect, test, vi } from "vitest";
import { VAT_RATE } from "../domain/catalog";
import { buildCheckoutPlan } from "../domain/plan";
import { createStripeGateway } from "./stripe-gateway";

function fakeStripe() {
  const create = vi.fn<(params: Stripe.Checkout.SessionCreateParams, options?: Stripe.RequestOptions) => Promise<unknown>>();
  create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1", expires_at: 1_800_000_000 });
  const stripe = {
    prices: { list: async () => ({ data: [
          { id: "price_reservations", lookup_key: "reservations_monthly" },
          { id: "price_site_setup", lookup_key: "site_setup" },
        ],
       }) },
    taxRates: { list: async () => ({ data: [{ id: "txr_1", metadata: { cubierto_key: VAT_RATE.key } }] }) },
    checkout: { sessions: { create } },
  } as unknown as Stripe;
  return { stripe, create };
}

describe("BILL-03 · sesión de Checkout en Stripe", () => {
  test("BILL-03: desactiva Managed Payments y cobra con el IVA y los datos fiscales propios", async () => {
    const plan = buildCheckoutPlan({ modules: ["RESERVATIONS"], pilot: false });
    if (!plan.ok) throw new Error(plan.code);
    const { stripe, create } = fakeStripe();

    await createStripeGateway(stripe).createCheckoutSession(
      {
        customerId: "cus_1",
        tenantId: "tenant_1",
        checkoutId: "checkout_1",
        plan: plan.value,
        successUrl: "https://app.example.test/ok",
        cancelUrl: "https://app.example.test/no",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
      },
      "checkout:checkout_1",
    );

    expect(create).toHaveBeenCalledOnce();
    const [params, options] = create.mock.calls[0]!;
    expect(params).toMatchObject({
      mode: "subscription",
      managed_payments: { enabled: false },
      allowed_payment_method_types: ["card", "sepa_debit"],
      tax_id_collection: { enabled: true },
      line_items: [{ price: "price_reservations", quantity: 1, tax_rates: ["txr_1"] }],
    });
    expect(options).toEqual({ idempotencyKey: "checkout:checkout_1" });
  });
});

describe("BILL-04 · pago del alta de la web en Stripe", () => {
  test("BILL-04: es un pago único de site_setup con IVA y factura, sin Managed Payments ni cuotas", async () => {
    const { stripe, create } = fakeStripe();
    await createStripeGateway(stripe).createSiteSetupSession(
      {
        customerId: "cus_1",
        tenantId: "tenant_1",
        checkoutId: "checkout_2",
        setupUnitCents: null,
        successUrl: "https://app.example.test/ok",
        cancelUrl: "https://app.example.test/no",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
      },
      "site-setup:checkout_2",
    );
    const [params, options] = create.mock.calls[0]!;
    expect(params).toMatchObject({
      mode: "payment",
      customer: "cus_1",
      managed_payments: { enabled: false },
      allowed_payment_method_types: ["card", "sepa_debit"],
      line_items: [{ price: "price_site_setup", quantity: 1, tax_rates: ["txr_1"] }],
      invoice_creation: { enabled: true },
    });
    // Stripe rechaza `subscription_data` en modo pago.
    expect(params).not.toHaveProperty("subscription_data");
    expect(options).toEqual({ idempotencyKey: "site-setup:checkout_2" });
  });
});

describe("BILL-11 · alta rebajada en Stripe", () => {
  test("BILL-11: cobra el mismo producto con otro importe y deja la cuota con su precio del catálogo", async () => {
    const plan = buildCheckoutPlan({ modules: ["SITE", "RESERVATIONS"], pilot: false, setupCents: 19900 });
    if (!plan.ok) throw new Error(plan.code);
    const { stripe, create } = fakeStripe();
    await createStripeGateway(stripe).createCheckoutSession(
      {
        customerId: "cus_1",
        tenantId: "tenant_1",
        checkoutId: "checkout_3",
        plan: { ...plan.value, monthlyKeys: ["reservations_monthly"] },
        successUrl: "https://app.example.test/ok",
        cancelUrl: "https://app.example.test/no",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
      },
      "checkout:checkout_3",
    );
    expect(create.mock.calls[0]![0].line_items).toEqual([
      { price: "price_reservations", quantity: 1, tax_rates: ["txr_1"] },
      {
        price_data: { currency: "eur", product: "cubierto_site_setup", unit_amount: 16446, tax_behavior: "exclusive" },
        quantity: 1,
        tax_rates: ["txr_1"],
      },
    ]);
  });
});
