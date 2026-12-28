import type Stripe from "stripe";
import { BillingGatewayError, type BillingGateway } from "../application/gateway";
import { catalogPrice, PORTAL_CONFIGURATION_KEY, SETUP_LOOKUP_KEYS, VAT_RATE, type LookupKey } from "../domain/catalog";
import { subscriptionItemChanges } from "../domain/item-changes";
import type {
  CheckoutSessionSnapshot,
  CustomerSnapshot,
  DiscountSnapshot,
  InvoiceSnapshot,
  PaymentMethodSnapshot,
  SubscriptionSnapshot,
} from "../domain/snapshots";
import { getStripe } from "./stripe-client";

/**
 * Implementación real de `BillingGateway` con el SDK de Stripe. Busca precios, IVA y portal por
 * sus claves (`lookup_key` y metadatos), nunca por id guardado (05-pagos §3), con una caché de
 * 10 minutos por instancia.
 */

const CACHE_MS = 10 * 60 * 1000;
/** Lo que necesita `subscriptionSnapshot` (forma de pago y cupón). */
const SUBSCRIPTION_EXPAND = ["default_payment_method", "discounts.source.coupon"];
const cache = new Map<string, { value: unknown; until: number }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as T;
  const value = await load();
  cache.set(key, { value, until: Date.now() + CACHE_MS });
  return value;
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function toDate(seconds: number): Date {
  return new Date(seconds * 1000);
}

async function priceIds(stripe: Stripe, keys: readonly LookupKey[]): Promise<Map<string, string>> {
  const all = await cached("prices", async () => {
    const list = await stripe.prices.list({ active: true, limit: 100 });
    return list.data.filter((price) => price.lookup_key).map((price) => [price.lookup_key as string, price.id] as const);
  });
  const map = new Map(all);
  for (const key of keys) {
    if (!map.has(key)) throw new BillingGatewayError(`Falta el precio ${key} en Stripe: ejecuta pnpm stripe:seed`);
  }
  return map;
}

async function vatRateId(stripe: Stripe): Promise<string> {
  return cached("vat", async () => {
    const list = await stripe.taxRates.list({ active: true, limit: 100 });
    const rate = list.data.find((r) => r.metadata?.cubierto_key === VAT_RATE.key);
    if (!rate) throw new BillingGatewayError("Falta el tipo IVA 21 % en Stripe: ejecuta pnpm stripe:seed");
    return rate.id;
  });
}

async function portalConfigurationId(stripe: Stripe): Promise<string | undefined> {
  return cached("portal", async () => {
    const list = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
    return list.data.find((c) => c.metadata?.cubierto_key === PORTAL_CONFIGURATION_KEY)?.id;
  });
}

function discountOf(subscription: Stripe.Subscription): DiscountSnapshot | null {
  for (const entry of subscription.discounts) {
    if (typeof entry === "string") continue;
    const coupon = entry.source.coupon;
    if (!coupon || typeof coupon === "string") continue;
    return { couponId: coupon.id, percentOff: coupon.percent_off, end: entry.end ? toDate(entry.end).toISOString() : null };
  }
  return null;
}

function paymentMethodOf(value: string | Stripe.PaymentMethod | null): PaymentMethodSnapshot | null {
  if (!value || typeof value === "string") return null;
  if (value.type === "card") return { type: "card", brand: value.card?.brand ?? null, last4: value.card?.last4 ?? null };
  if (value.type === "sepa_debit") return { type: "sepa_debit", brand: null, last4: value.sepa_debit?.last4 ?? null };
  return { type: "other", brand: null, last4: null };
}

export function subscriptionSnapshot(subscription: Stripe.Subscription): SubscriptionSnapshot {
  const items = subscription.items.data.map((item) => ({
    stripeItemId: item.id,
    lookupKey: item.price.lookup_key,
    unitAmountCents: item.price.unit_amount ?? 0,
    quantity: item.quantity ?? 1,
  }));
  // Desde la API 2025-03-31 el periodo va en cada item: el de la suscripción es el que acaba más tarde.
  const periodEnd = Math.max(...subscription.items.data.map((item) => item.current_period_end), 0);
  return {
    id: subscription.id,
    customerId: idOf(subscription.customer) ?? "",
    status: subscription.status,
    currentPeriodEnd: toDate(periodEnd),
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    trialEnd: subscription.trial_end ? toDate(subscription.trial_end) : null,
    items,
    discount: discountOf(subscription),
    paymentMethod: paymentMethodOf(subscription.default_payment_method),
  };
}

export function invoiceSnapshot(invoice: Stripe.Invoice): InvoiceSnapshot {
  const taxCents = (invoice.total_taxes ?? []).reduce((sum, tax) => sum + tax.amount, 0);
  return {
    id: invoice.id ?? "",
    customerId: idOf(invoice.customer as string | { id: string } | null) ?? "",
    subscriptionId: idOf(invoice.parent?.subscription_details?.subscription ?? null),
    number: invoice.number,
    status: invoice.status ?? "draft",
    totalCents: invoice.total,
    taxCents,
    hostedUrl: invoice.hosted_invoice_url ?? null,
    pdfUrl: invoice.invoice_pdf ?? null,
    issuedAt: toDate(invoice.status_transitions?.finalized_at ?? invoice.created),
  };
}

function wrap<T>(what: string, run: () => Promise<T>): Promise<T> {
  return run().catch((error: unknown) => {
    if (error instanceof BillingGatewayError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new BillingGatewayError(`Stripe (${what}): ${message}`);
  });
}

/** Etiqueta del flujo de alta en el dashboard de Stripe (con sufijo aleatorio fijo, como pide Stripe). */
const CHECKOUT_INTEGRATION_ID = "cubierto_alta_qhzmwpte";

/** Lo común a todo Checkout: cliente, IVA, datos fiscales, tarjeta o SEPA, español y caducidad (05-pagos §4). */
async function commonSessionParams(
  stripe: Stripe,
  input: { customerId: string; tenantId: string; checkoutId: string; successUrl: string; cancelUrl: string; expiresAt: Date },
  keys: readonly LookupKey[],
  setupUnitCents: number | null,
) {
  const [prices, vat] = await Promise.all([priceIds(stripe, keys), vatRateId(stripe)]);
  // Alta rebajada (BILL-11): el mismo producto, para que la factura diga lo mismo, con otro importe.
  const priceOf = (key: LookupKey) =>
    setupUnitCents !== null && (SETUP_LOOKUP_KEYS as readonly string[]).includes(key)
      ? {
          price_data: {
            currency: "eur",
            product: catalogPrice(key).productId,
            unit_amount: setupUnitCents,
            tax_behavior: "exclusive" as const,
          },
        }
      : { price: prices.get(key) as string };
  return {
    // Sin Managed Payments aunque la cuenta lo tenga activado por defecto: ahí el vendedor y el IVA son
    // de Stripe, y aquí factura Manuel con su propio IVA y el NIF del local (05-pagos §4). Además, Stripe
    // rechaza con él los métodos de pago, `customer_update` y `tax_id_collection` de esta sesión.
    managed_payments: { enabled: false },
    integration_identifier: CHECKOUT_INTEGRATION_ID,
    customer: input.customerId,
    locale: "es",
    line_items: keys.map((key) => ({ ...priceOf(key), quantity: 1, tax_rates: [vat] })),
    // Filtro sobre los métodos activos en el dashboard: tarjeta y SEPA (05-pagos §4).
    allowed_payment_method_types: ["card", "sepa_debit"],
    billing_address_collection: "required",
    tax_id_collection: { enabled: true, required: "if_supported" },
    customer_update: { name: "auto", address: "auto" },
    // 05-pagos §8: aceptar las condiciones. Necesita su URL en el dashboard de Stripe (textos pendientes del abogado).
    ...(process.env.STRIPE_REQUIRE_TERMS === "true" ? { consent_collection: { terms_of_service: "required" as const } } : {}),
    metadata: { tenantId: input.tenantId, checkoutId: input.checkoutId },
    client_reference_id: input.tenantId,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    expires_at: Math.floor(input.expiresAt.getTime() / 1000),
  } satisfies Omit<Stripe.Checkout.SessionCreateParams, "mode">;
}

function createdSession(session: Stripe.Checkout.Session): { id: string; url: string; expiresAt: Date } {
  if (!session.url) throw new BillingGatewayError("Stripe no ha devuelto la URL del checkout");
  return { id: session.id, url: session.url, expiresAt: toDate(session.expires_at) };
}

export function createStripeGateway(stripe: Stripe = getStripe()): BillingGateway {
  return {
    createCustomer: (input, idempotencyKey) =>
      wrap("crear cliente", async () => {
        const customer = await stripe.customers.create(
          {
            name: input.name,
            ...(input.email ? { email: input.email } : {}),
            preferred_locales: ["es"],
            metadata: { tenantId: input.tenantId },
            ...(input.taxId ? { tax_id_data: [{ type: "es_cif", value: input.taxId }] } : {}),
          },
          { idempotencyKey },
        );
        return { id: customer.id };
      }),

    createCheckoutSession: (input, idempotencyKey) =>
      wrap("crear checkout", async () => {
        const { plan } = input;
        const keys: LookupKey[] = [...plan.monthlyKeys, ...(plan.setupKey ? [plan.setupKey] : [])];
        const common = await commonSessionParams(stripe, input, keys, plan.setupUnitCents);
        const session = await stripe.checkout.sessions.create(
          {
            ...common,
            mode: "subscription",
            ...(plan.couponId ? { discounts: [{ coupon: plan.couponId }] } : {}),
            subscription_data: {
              metadata: common.metadata,
              ...(plan.trialDays ? { trial_period_days: plan.trialDays } : {}),
            },
          },
          { idempotencyKey },
        );
        return createdSession(session);
      }),

    createSiteSetupSession: (input, idempotencyKey) =>
      wrap("crear el pago de la web", async () => {
        const common = await commonSessionParams(stripe, input, ["site_setup"], input.setupUnitCents);
        const session = await stripe.checkout.sessions.create(
          {
            ...common,
            mode: "payment",
            // En modo pago, Stripe solo hace factura si se pide: tiene que salir en el panel como las demás (BILL-10).
            invoice_creation: { enabled: true, invoice_data: { metadata: common.metadata } },
            payment_intent_data: { metadata: common.metadata },
          },
          { idempotencyKey },
        );
        return createdSession(session);
      }),

    expireCheckoutSession: (id) =>
      wrap("caducar checkout", async () => {
        const session = await stripe.checkout.sessions.retrieve(id);
        if (session.status === "open") await stripe.checkout.sessions.expire(id);
      }),

    createPortalSession: (input) =>
      wrap("abrir portal", async () => {
        const configuration = await portalConfigurationId(stripe);
        const session = await stripe.billingPortal.sessions.create({
          customer: input.customerId,
          return_url: input.returnUrl,
          locale: "es",
          ...(configuration ? { configuration } : {}),
        });
        return { url: session.url };
      }),

    getSubscription: (id) =>
      wrap("leer suscripción", async () =>
        subscriptionSnapshot(
          await stripe.subscriptions.retrieve(id, { expand: SUBSCRIPTION_EXPAND }),
        ),
      ),

    getInvoice: (id) => wrap("leer factura", async () => invoiceSnapshot(await stripe.invoices.retrieve(id))),

    getCustomer: (id) =>
      wrap("leer cliente", async () => {
        const customer = await stripe.customers.retrieve(id, { expand: ["tax_ids"] });
        if (customer.deleted) return null;
        return { id: customer.id, name: customer.name ?? null, taxId: customer.tax_ids?.data[0]?.value ?? null } satisfies CustomerSnapshot;
      }),

    getCheckoutSession: (id) =>
      wrap("leer checkout", async () => {
        const session = await stripe.checkout.sessions.retrieve(id);
        return {
          id: session.id,
          customerId: idOf(session.customer),
          subscriptionId: idOf(session.subscription),
          status: session.status ?? "open",
          paymentStatus: session.payment_status,
        } satisfies CheckoutSessionSnapshot;
      }),

    updateSubscriptionItems: (input, idempotencyKey) =>
      wrap("cambiar módulos", async () => {
        const changes = subscriptionItemChanges(input.current, input.targetKeys);
        const [prices, vat] = await Promise.all([priceIds(stripe, changes.add), vatRateId(stripe)]);
        const subscription = await stripe.subscriptions.update(
          input.subscriptionId,
          {
            items: [
              ...changes.remove.map((id) => ({ id, deleted: true })),
              ...changes.add.map((key) => ({ price: prices.get(key) as string, quantity: 1, tax_rates: [vat] })),
            ],
            proration_behavior: input.prorate ? "create_prorations" : "none",
            expand: SUBSCRIPTION_EXPAND,
          },
          { idempotencyKey },
        );
        return subscriptionSnapshot(subscription);
      }),

    setCancelAtPeriodEnd: (subscriptionId, cancel, idempotencyKey) =>
      wrap(cancel ? "programar la baja" : "deshacer la baja", async () =>
        subscriptionSnapshot(
          await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: cancel, expand: SUBSCRIPTION_EXPAND }, { idempotencyKey }),
        ),
      ),

    getChargeCustomerId: (id) =>
      wrap("leer cargo", async () => {
        const charge = await stripe.charges.retrieve(id);
        return idOf(charge.customer);
      }),
  };
}
