/** Tipos de evento del outbox que escribe `billing` (PLT-08). Los entrega `notifications`. */
export const BILLING_WELCOME_EVENT = "billing.welcome";
export const BILLING_PAYMENT_FAILED_EVENT = "billing.payment_failed";
export const BILLING_ADMIN_ALERT_EVENT = "billing.admin_alert";
/** BILL-04: enlace de pago del alta de la web, y aviso de que ya está en el plan. */
export const BILLING_SITE_SETUP_LINK_EVENT = "billing.site_setup_link";
export const BILLING_SITE_ADDED_EVENT = "billing.site_added";

/**
 * Por qué se avisa al superadmin (05-pagos §5, BILL-08 y BILL-09). Disputas, devoluciones y avisos de
 * fraude no cambian el estado del local: Manuel decide qué hacer desde Stripe. SITE_*: el alta de la
 * web de un local que ya paga (BILL-04), pagada, rechazada por el banco o pagada sin plan al que sumarla.
 */
export type BillingAlertKind =
  | "SEPA_FAILED"
  | "SUSPENDED"
  | "DISPUTE"
  | "REFUND"
  | "FRAUD_WARNING"
  | "SITE_PAID"
  | "SITE_PAYMENT_FAILED"
  | "SITE_PAID_NOT_ADDED";

export interface BillingWelcomePayload {
  tenantId: string;
  tenantName: string;
}

export interface BillingSiteSetupLinkPayload {
  tenantId: string;
  tenantName: string;
  /** El enlace se lee al enviar: si ya no vale, el email no sale. */
  checkoutId: string;
}

export interface BillingSiteAddedPayload {
  tenantId: string;
  tenantName: string;
  /** Cuota mensual sin IVA a precio de catálogo con la web dentro. */
  monthlyCents: number;
  /** Añadida sin cobrar el alta: el email no habla de ningún pago. */
  free?: boolean;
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
  /** Cargo de una disputa, devolución o aviso de fraude: de él sale el cliente si el evento no lo trae. */
  chargeId: string | null;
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
  "charge.dispute.created",
  "charge.refunded",
  "radar.early_fraud_warning.created",
] as const;

/** Eventos de riesgo: solo avisan al superadmin (BILL-08). */
export const RISK_ALERTS: Readonly<Record<string, BillingAlertKind>> = {
  "charge.dispute.created": "DISPUTE",
  "charge.refunded": "REFUND",
  "radar.early_fraud_warning.created": "FRAUD_WARNING",
};

export function isHandledStripeEvent(type: string): boolean {
  return (HANDLED_STRIPE_EVENTS as readonly string[]).includes(type);
}
