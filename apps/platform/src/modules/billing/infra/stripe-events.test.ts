import type Stripe from "stripe";
import { describe, expect, test } from "vitest";
import { toBillingEvent } from "./stripe-events";

function stripeEvent(type: string, object: Record<string, unknown>): Stripe.Event {
  return { id: "evt_1", type, data: { object } } as unknown as Stripe.Event;
}

describe("BILL-08 · eventos de Stripe", () => {
  test("BILL-08: disputa y aviso de fraude llevan el cargo para encontrar el cliente", () => {
    expect(toBillingEvent(stripeEvent("charge.dispute.created", { id: "dp_1", charge: "ch_1" }))).toMatchObject({ chargeId: "ch_1", customerId: null });
    expect(toBillingEvent(stripeEvent("radar.early_fraud_warning.created", { id: "issfr_1", charge: "ch_2" }))).toMatchObject({ chargeId: "ch_2" });
  });

  test("BILL-08: una devolución lleva el cargo y su cliente", () => {
    expect(toBillingEvent(stripeEvent("charge.refunded", { id: "ch_3", customer: "cus_1" }))).toMatchObject({ chargeId: "ch_3", customerId: "cus_1" });
  });

  test("BILL-08: un evento que no tratamos → null", () => {
    expect(toBillingEvent(stripeEvent("payment_intent.created", { id: "pi_1" }))).toBeNull();
  });
});
