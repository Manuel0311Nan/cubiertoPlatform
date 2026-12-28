import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

const SECRET = "whsec_test_only_for_vitest";
const stripe = new Stripe("sk_test_only_for_vitest");

vi.mock("@/observability/report", () => ({ reportProblem: vi.fn(), reportException: vi.fn() }));

beforeAll(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_only_for_vitest");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
});
afterAll(() => vi.unstubAllEnvs());

function signedRequest(payload: string, secret = SECRET) {
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return new Request("http://app.localhost:3000/api/webhooks/stripe", {
    method: "POST",
    headers: { "stripe-signature": signature, "content-type": "application/json" },
    body: payload,
  });
}

describe("BILL-08 · ruta del webhook de Stripe", () => {
  test("BILL-08: firma inválida → 400 y aviso a Sentry", async () => {
    const { POST } = await import("./route");
    const { reportProblem } = await import("@/observability/report");
    const payload = JSON.stringify({ id: "evt_bad", type: "invoice.paid", data: { object: {} } });
    const response = await POST(signedRequest(payload, "whsec_otro"));
    expect(response.status).toBe(400);
    expect(reportProblem).toHaveBeenCalled();

    const unsigned = await POST(new Request("http://app.localhost:3000/api/webhooks/stripe", { method: "POST", body: payload }));
    expect(unsigned.status).toBe(400);
  });

  test("BILL-08: un evento firmado que no nos interesa → 200 sin efectos", async () => {
    const { POST } = await import("./route");
    const payload = JSON.stringify({ id: "evt_ok", object: "event", type: "payment_intent.created", data: { object: { id: "pi_1" } } });
    const response = await POST(signedRequest(payload));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, status: "ignored" });
  });
});
