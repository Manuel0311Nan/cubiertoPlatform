import { after } from "next/server";
import { defaultBillingDeps } from "@/modules/billing/application/deps";
import { handleBillingEvent } from "@/modules/billing/application/webhook";
import { toBillingEvent, verifyStripeEvent } from "@/modules/billing/infra/stripe-events";
import { dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import { reportException, reportProblem } from "@/observability/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * BILL-08 (PLT-07): webhook de Stripe. Lee el cuerpo en crudo para verificar la firma.
 * Firma inválida → 400 y Sentry. Evento repetido o que no nos interesa → 200 sin efectos.
 * Si algo falla al procesarlo → 500 para que Stripe lo reintente.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    reportProblem("Webhook de Stripe sin STRIPE_WEBHOOK_SECRET");
    return new Response("Not configured", { status: 500 });
  }

  const payload = await request.text();
  let event;
  try {
    event = verifyStripeEvent(payload, request.headers.get("stripe-signature"), secret);
  } catch {
    reportProblem("Webhook de Stripe con firma inválida", { tags: { webhook: "stripe" } });
    return new Response("Invalid signature", { status: 400 });
  }

  const billingEvent = toBillingEvent(event);
  if (!billingEvent) return Response.json({ received: true, status: "ignored" });

  try {
    const outcome = await handleBillingEvent(billingEvent, await defaultBillingDeps());
    if (outcome.outboxEventIds.length > 0) {
      // Los emails salen después del commit (PLT-08); si fallan, los recoge el barrido.
      after(async () => {
        for (const id of outcome.outboxEventIds) await dispatchOutboxEvent(id);
      });
    }
    return Response.json({ received: true, status: outcome.status });
  } catch (error) {
    reportException(error, {
      tenantId: null,
      tags: { webhook: "stripe", stripeEvent: billingEvent.type, stripeEventId: billingEvent.id },
    });
    return new Response("Error", { status: 500 });
  }
}
