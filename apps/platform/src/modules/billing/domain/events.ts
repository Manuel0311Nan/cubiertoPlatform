/** Tipos de evento del outbox que escribe `billing` (PLT-08). Los entrega `notifications`. */
export const BILLING_WELCOME_EVENT = "billing.welcome";
export const BILLING_PAYMENT_FAILED_EVENT = "billing.payment_failed";
export const BILLING_ADMIN_ALERT_EVENT = "billing.admin_alert";

/** Por qué se avisa al superadmin (05-pagos §5 y BILL-09). */
export type BillingAlertKind = "SEPA_FAILED" | "SUSPENDED";

export interface BillingWelcomePayload {
  tenantId: string;
  tenantName: string;
}

export interface BillingPaymentFailedPayload {
  tenantId: string;
  tenantName: string;
  /** Factura alojada de Stripe para pagarla; null si no hay. */
  payUrl: string | null;
}

export interface BillingAdminAlertPayload {
  tenantId: string;
  tenantName: string;
  kind: BillingAlertKind;
}

/** Lo que Stripe nos manda y nos interesa (BILL-08), ya sin el SDK. */
export interface BillingEvent {
  id: string;
  type: string;
  customerId: string | null;
  subscriptionId: string | null;
  invoiceId: string | null;
  checkoutSessionId: string | null;
}

export const HANDLED_STRIPE_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.finalized",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.updated",
] as const;

export function isHandledStripeEvent(type: string): boolean {
  return (HANDLED_STRIPE_EVENTS as readonly string[]).includes(type);
}
