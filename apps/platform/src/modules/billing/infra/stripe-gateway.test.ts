import type Stripe from "stripe";
import { describe, expect, test, vi } from "vitest";
import { VAT_RATE } from "../domain/catalog";
import { buildCheckoutPlan } from "../domain/plan";
import { createStripeGateway } from "./stripe-gateway";

function fakeStripe() {
  const create = vi.fn<(params: Stripe.Checkout.SessionCreateParams, options?: Stripe.RequestOptions) => Promise<unknown>>();
  create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1", expires_at: 1_800_000_000 });
  const stripe = {
    prices: { list: async () => ({ data: [{ id: "price_reservations", lookup_key: "reservations_monthly" }] }) },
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
