import type { CheckoutSessionSnapshot, CustomerSnapshot, InvoiceSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import type { MonthlyLookupKey } from "../domain/catalog";
import { itemsAfterChanges } from "../domain/item-changes";
import type { SubscriptionItemSnapshot } from "../domain/snapshots";
import type { BillingGateway } from "./gateway";

/**
 * Stripe falso para los tests de `billing` (nunca proveedores reales en tests, CLAUDE.md §11).
 * Guarda el estado "actual" de cada objeto, que es lo que lee el webhook (BILL-08).
 */
export class FakeBillingGateway implements BillingGateway {
  customers = new Map<string, CustomerSnapshot & { tenantId: string; email: string | null }>();
  subscriptions = new Map<string, SubscriptionSnapshot>();
  invoices = new Map<string, InvoiceSnapshot>();
  sessions = new Map<string, CheckoutSessionSnapshot & { url: string; expiresAt: Date; input: unknown }>();
  expired: string[] = [];
  charges = new Map<string, string | null>();
  idempotencyKeys: string[] = [];
  failNextCheckout = false;
  failNextUpdate = false;
  /** Cambios de items pedidos, en orden: para comprobar prorrateo y claves de idempotencia. */
  itemUpdates: { subscriptionId: string; targetKeys: MonthlyLookupKey[]; prorate: boolean; idempotencyKey: string }[] = [];
  private n = 0;

  private next(prefix: string): string {
    this.n += 1;
    return `${prefix}_fake_${this.n}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async createCustomer(input: { tenantId: string; name: string; email: string | null; taxId: string | null }, idempotencyKey: string) {
    this.idempotencyKeys.push(idempotencyKey);
    const existing = [...this.customers.values()].find((c) => c.tenantId === input.tenantId);
    if (existing) return { id: existing.id };
    const id = this.next("cus");
    this.customers.set(id, { id, name: input.name, taxId: input.taxId, tenantId: input.tenantId, email: input.email });
    return { id };
  }

  async createCheckoutSession(input: Parameters<BillingGateway["createCheckoutSession"]>[0], idempotencyKey: string) {
    return this.openSession(input, idempotencyKey);
  }

  async createSiteSetupSession(input: Parameters<BillingGateway["createSiteSetupSession"]>[0], idempotencyKey: string) {
    return this.openSession(input, idempotencyKey);
  }

  private openSession(input: { customerId: string; expiresAt: Date }, idempotencyKey: string) {
    this.idempotencyKeys.push(idempotencyKey);
    if (this.failNextCheckout) {
      this.failNextCheckout = false;
      throw new Error("Stripe caído");
    }
    const id = this.next("cs");
    const url = `https://checkout.stripe.test/${id}`;
    this.sessions.set(id, {
      id,
      customerId: input.customerId,
      subscriptionId: null,
      status: "open",
      paymentStatus: "unpaid",
      url,
      expiresAt: input.expiresAt,
      input,
    });
    return { id, url, expiresAt: input.expiresAt };
  }

  async expireCheckoutSession(id: string) {
    this.expired.push(id);
    const session = this.sessions.get(id);
    if (session) session.status = "expired";
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }) {
    return { url: `https://billing.stripe.test/${input.customerId}` };
  }

  async getSubscription(id: string) {
    const subscription = this.subscriptions.get(id);
    if (!subscription) throw new Error(`No such subscription ${id}`);
    return structuredClone(subscription);
  }

  async getInvoice(id: string) {
    const invoice = this.invoices.get(id);
    if (!invoice) throw new Error(`No such invoice ${id}`);
    return structuredClone(invoice);
  }

  async getCustomer(id: string) {
    const customer = this.customers.get(id);
    return customer ? { id: customer.id, name: customer.name, taxId: customer.taxId } : null;
  }

  async getCheckoutSession(id: string) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`No such session ${id}`);
    const { id: sid, customerId, subscriptionId, status, paymentStatus } = session;
    return { id: sid, customerId, subscriptionId, status, paymentStatus };
  }

  async getChargeCustomerId(id: string) {
    if (!this.charges.has(id)) throw new Error(`No such charge ${id}`);
    return this.charges.get(id) ?? null;
  }

  /** Simula el pago único del alta de la web: `unpaid` es una domiciliación que el banco aún no ha confirmado. */
  completePayment(sessionId: string, paymentStatus: "paid" | "unpaid" = "paid") {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`No such session ${sessionId}`);
    session.status = "complete";
    session.paymentStatus = paymentStatus;
  }

  /** Simula que el cliente paga el Checkout: crea la suscripción y la primera factura. */
  completeSession(sessionId: string, subscription: Omit<SubscriptionSnapshot, "id" | "customerId">, invoice?: Partial<InvoiceSnapshot>) {
    const session = this.sessions.get(sessionId);
    if (!session?.customerId) throw new Error("Sesión sin cliente");
    const subscriptionId = this.next("sub");
    this.subscriptions.set(subscriptionId, { id: subscriptionId, customerId: session.customerId, ...subscription });
    session.subscriptionId = subscriptionId;
    session.status = "complete";
    session.paymentStatus = "paid";
    const invoiceId = this.next("in");
    this.invoices.set(invoiceId, {
      id: invoiceId,
      customerId: session.customerId,
      subscriptionId,
      number: "CUB-0001",
      status: "paid",
      totalCents: 49900,
      taxCents: 8660,
      hostedUrl: `https://invoice.stripe.test/${invoiceId}`,
      pdfUrl: `https://invoice.stripe.test/${invoiceId}.pdf`,
      issuedAt: new Date("2027-01-15T10:00:00Z"),
      ...invoice,
    });
    return { subscriptionId, invoiceId, customerId: session.customerId };
  }

  async updateSubscriptionItems(
    input: { subscriptionId: string; current: readonly SubscriptionItemSnapshot[]; targetKeys: readonly MonthlyLookupKey[]; prorate: boolean },
    idempotencyKey: string,
  ) {
    this.idempotencyKeys.push(idempotencyKey);
    if (this.failNextUpdate) {
      this.failNextUpdate = false;
      throw new Error("Stripe caído");
    }
    const subscription = this.subscriptions.get(input.subscriptionId);
    if (!subscription) throw new Error(`No such subscription ${input.subscriptionId}`);
    this.itemUpdates.push({ subscriptionId: input.subscriptionId, targetKeys: [...input.targetKeys], prorate: input.prorate, idempotencyKey });
    // Como Stripe: parte de los items que tiene de verdad, no de los que cree quien llama.
    subscription.items = itemsAfterChanges(subscription.items, input.targetKeys, (key) => this.next(`si_${key}`));
    return structuredClone(subscription);
  }

  async setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean, idempotencyKey: string) {
    this.idempotencyKeys.push(idempotencyKey);
    const subscription = this.subscriptions.get(subscriptionId);
    if (!subscription) throw new Error(`No such subscription ${subscriptionId}`);
    subscription.cancelAtPeriodEnd = cancel;
    return structuredClone(subscription);
  }
}
