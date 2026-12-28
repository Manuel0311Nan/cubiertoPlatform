import type Stripe from "stripe";
import { isHandledStripeEvent, type BillingEvent } from "../domain/events";
import { getStripe } from "./stripe-client";

/** BILL-08: verifica la firma con STRIPE_WEBHOOK_SECRET. Lanza si no es válida. */
export function verifyStripeEvent(payload: string, signature: string | null, secret: string, stripe: Stripe = getStripe()): Stripe.Event {
  if (!signature) throw new Error("Falta la cabecera Stripe-Signature");
  return stripe.webhooks.constructEvent(payload, signature, secret);
}

function idOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string") return value.id;
  return null;
}

/** Lo que la plataforma necesita del evento: ids de lo que hay que volver a leer. null si no nos interesa. */
export function toBillingEvent(event: Stripe.Event): BillingEvent | null {
  if (!isHandledStripeEvent(event.type)) return null;
  const object = event.data.object as unknown as Record<string, unknown>;
  const base = { id: event.id, type: event.type, customerId: idOf(object.customer), subscriptionId: null, invoiceId: null, checkoutSessionId: null, chargeId: null };
  if (event.type.startsWith("checkout.session.")) return { ...base, checkoutSessionId: idOf(object.id) };
  if (event.type.startsWith("customer.subscription.")) return { ...base, subscriptionId: idOf(object.id) };
  if (event.type.startsWith("invoice.")) return { ...base, invoiceId: idOf(object.id) };
  if (event.type === "customer.updated") return { ...base, customerId: idOf(object.id) };
  if (event.type === "charge.refunded") return { ...base, chargeId: idOf(object.id) };
  // La disputa y el aviso de fraude no traen el cliente: sale del cargo.
  if (event.type === "charge.dispute.created" || event.type === "radar.early_fraud_warning.created") {
    return { ...base, chargeId: idOf(object.charge) };
  }
  return null;
}
