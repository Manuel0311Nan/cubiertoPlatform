/**
 * Lo que la plataforma necesita de los objetos de Stripe, sin depender del SDK: lo rellena
 * `infra/stripe-gateway.ts` leyendo siempre el estado actual de Stripe (BILL-08), y los tests lo
 * construyen a mano.
 */

export interface SubscriptionItemSnapshot {
  stripeItemId: string;
  lookupKey: string | null;
  unitAmountCents: number;
  quantity: number;
}

export interface DiscountSnapshot {
  couponId: string;
  percentOff: number | null;
  /** Hasta cuándo dura el cupón (null = siempre). */
  end: string | null;
}

export interface PaymentMethodSnapshot {
  type: "card" | "sepa_debit" | "other";
  brand: string | null;
  last4: string | null;
}

export interface SubscriptionSnapshot {
  id: string;
  customerId: string;
  status: string;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  trialEnd: Date | null;
  items: SubscriptionItemSnapshot[];
  discount: DiscountSnapshot | null;
  paymentMethod: PaymentMethodSnapshot | null;
}

export interface InvoiceSnapshot {
  id: string;
  customerId: string;
  subscriptionId: string | null;
  number: string | null;
  status: string;
  totalCents: number;
  taxCents: number;
  hostedUrl: string | null;
  pdfUrl: string | null;
  issuedAt: Date;
}

export interface CustomerSnapshot {
  id: string;
  name: string | null;
  taxId: string | null;
}

export interface CheckoutSessionSnapshot {
  id: string;
  customerId: string | null;
  subscriptionId: string | null;
  /** complete | expired | open */
  status: string;
  /** paid | unpaid | no_payment_required */
  paymentStatus: string;
}
