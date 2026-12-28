import type { MonthlyLookupKey } from "../domain/catalog";
import type { CheckoutPlan } from "../domain/plan";
import type {
  CheckoutSessionSnapshot,
  CustomerSnapshot,
  InvoiceSnapshot,
  SubscriptionItemSnapshot,
  SubscriptionSnapshot,
} from "../domain/snapshots";

/**
 * Lo que `billing` necesita de Stripe. La implementación real está en `infra/stripe-gateway.ts`;
 * los tests usan una falsa. Ninguna de estas llamadas se hace dentro de una transacción (CLAUDE.md §11),
 * y las que crean objetos llevan clave de idempotencia (05-pagos §9).
 */
export interface BillingGateway {
  createCustomer(
    input: { tenantId: string; name: string; email: string | null; taxId: string | null },
    idempotencyKey: string,
  ): Promise<{ id: string }>;
  createCheckoutSession(
    input: {
      customerId: string;
      tenantId: string;
      checkoutId: string;
      plan: CheckoutPlan;
      successUrl: string;
      cancelUrl: string;
      expiresAt: Date;
    },
    idempotencyKey: string,
  ): Promise<{ id: string; url: string; expiresAt: Date }>;
  /**
   * BILL-04: pago único del alta de la web (`site_setup`) de un local que ya tiene suscripción, con su
   * factura. No toca la suscripción: la web se suma al confirmarse el pago.
   */
  createSiteSetupSession(
    input: {
      customerId: string;
      tenantId: string;
      checkoutId: string;
      /** Importe sin IVA si el alta está rebajada (BILL-11); null = el del catálogo. */
      setupUnitCents: number | null;
      successUrl: string;
      cancelUrl: string;
      expiresAt: Date;
    },
    idempotencyKey: string,
  ): Promise<{ id: string; url: string; expiresAt: Date }>;
  expireCheckoutSession(id: string): Promise<void>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  getSubscription(id: string): Promise<SubscriptionSnapshot>;
  getInvoice(id: string): Promise<InvoiceSnapshot>;
  getCustomer(id: string): Promise<CustomerSnapshot | null>;
  getCheckoutSession(id: string): Promise<CheckoutSessionSnapshot>;
  /**
   * BILL-04 a BILL-06: deja la suscripción con exactamente `targetKeys` como cuotas mensuales.
   * Quita los items que sobran y añade los que faltan con el IVA 21 %. `prorate`: añadir se
   * prorratea en la próxima factura; quitar a final de periodo va sin prorrateo. Devuelve el estado nuevo.
   */
  updateSubscriptionItems(
    input: { subscriptionId: string; current: readonly SubscriptionItemSnapshot[]; targetKeys: readonly MonthlyLookupKey[]; prorate: boolean },
    idempotencyKey: string,
  ): Promise<SubscriptionSnapshot>;
  /** BILL-06: baja de todo al final del periodo (`true`) o deshacerla (`false`). */
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean, idempotencyKey: string): Promise<SubscriptionSnapshot>;
  /** Cliente de un cargo (disputas, devoluciones y avisos de fraude); null si no tiene. */
  getChargeCustomerId(id: string): Promise<string | null>;
}

/** Fallo al hablar con Stripe (red, clave, parámetros). Quien llama da un mensaje claro y lo reporta. */
export class BillingGatewayError extends Error {
  override name = "BillingGatewayError";
}
