import { claimWebhookEvent, getSystemDb, getTenantDb } from "@cubierto/db";
import {
  BILLING_ADMIN_ALERT_EVENT,
  BILLING_PAYMENT_FAILED_EVENT,
  BILLING_WELCOME_EVENT,
  RISK_ALERTS,
  type BillingAdminAlertPayload,
  type BillingEvent,
  type BillingPaymentFailedPayload,
  type BillingWelcomePayload,
} from "../domain/events";
import type { CheckoutSessionSnapshot, CustomerSnapshot, InvoiceSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import { billedModules } from "../domain/state";
import type { BillingDeps } from "./deps";
import { addOutbox } from "./outbox-events";
import { findSiteSetup, handleSiteSetupPayment } from "./site-setup";
import { applySubscriptionSnapshot, upsertInvoice } from "./sync";

/**
 * BILL-08 · Procesa un evento de Stripe ya verificado:
 * 1. Si su id ya está en `ProcessedWebhook`, no hace nada.
 * 2. Lee de Stripe el estado actual de lo que toca (suscripción, factura, checkout, cliente), fuera
 *    de cualquier transacción: así da igual el orden en que lleguen los eventos.
 * 3. En una transacción del local: registra el evento, aplica el estado y escribe los emails en el
 *    outbox. Quien llama los envía después del commit.
 * Si algo falla, lanza: la ruta responde 500 y Stripe reintenta.
 */

export type WebhookOutcome =
  | { status: "processed"; tenantId: string; outboxEventIds: string[] }
  | { status: "duplicate" | "ignored"; outboxEventIds: [] };

const SOURCE = "stripe";

interface Fresh {
  session: CheckoutSessionSnapshot | null;
  invoice: InvoiceSnapshot | null;
  subscription: SubscriptionSnapshot | null;
  customer: CustomerSnapshot | null;
  customerId: string | null;
}

async function readFresh(event: BillingEvent, deps: BillingDeps): Promise<Fresh> {
  const { gateway } = deps;
  const session = event.checkoutSessionId ? await gateway.getCheckoutSession(event.checkoutSessionId) : null;
  const invoice = event.invoiceId ? await gateway.getInvoice(event.invoiceId) : null;
  const subscriptionId = event.subscriptionId ?? session?.subscriptionId ?? invoice?.subscriptionId ?? null;
  const subscription = subscriptionId ? await gateway.getSubscription(subscriptionId) : null;
  const customerId =
    event.customerId ??
    session?.customerId ??
    subscription?.customerId ??
    invoice?.customerId ??
    (event.chargeId ? await gateway.getChargeCustomerId(event.chargeId) : null);
  const customer = event.type === "customer.updated" && customerId ? await gateway.getCustomer(customerId) : null;
  return { session, invoice, subscription, customer, customerId };
}

export async function handleBillingEvent(event: BillingEvent, deps: BillingDeps): Promise<WebhookOutcome> {
  const system = getSystemDb();
  if (await system.processedWebhook.findUnique({ where: { id: event.id }, select: { id: true } })) {
    return { status: "duplicate", outboxEventIds: [] };
  }

  const fresh = await readFresh(event, deps);
  // El local sale del cliente de Stripe que creó la plataforma, nunca de datos que mande el navegador.
  const tenant = fresh.customerId
    ? await system.tenant.findUnique({ where: { stripeCustomerId: fresh.customerId }, select: { id: true, name: true } })
    : null;
  if (!tenant) return { status: "ignored", outboxEventIds: [] };

  // BILL-02: datos fiscales para el panel (tabla de plataforma; aplicar el estado actual es idempotente).
  if (fresh.customer) {
    await system.tenant.update({
      where: { id: tenant.id },
      data: { billingName: fresh.customer.name, billingTaxId: fresh.customer.taxId },
    });
  }

  // BILL-04: el pago del alta de la web de un local que ya paga sigue su propio camino.
  if (fresh.session) {
    const setup = await findSiteSetup(tenant.id, fresh.session.id);
    if (setup) return handleSiteSetupPayment({ event, tenant, setup, session: fresh.session }, deps);
  }

  const now = deps.now();
  const result = await getTenantDb(tenant.id).$tenantTransaction(async (tx) => {
    if (!(await claimWebhookEvent(tx, event.id, SOURCE))) return null;
    const outboxEventIds: string[] = [];

    if (event.type === "checkout.session.completed" && fresh.session) {
      await tx.billingCheckout.updateMany({
        where: { stripeSessionId: fresh.session.id, status: "OPEN" },
        data: { status: "COMPLETED", completedAt: now },
      });
      // La cortesía (activo sin pago) de un módulo que ahora se paga deja paso al cobro (05-pagos §5).
      if (fresh.subscription) {
        await tx.tenantModule.updateMany({
          where: { module: { in: billedModules(fresh.subscription.items) }, status: "ACTIVE", overrideReason: { not: null } },
          data: { overrideReason: null },
        });
      }
      outboxEventIds.push(
        await addOutbox(tx, BILLING_WELCOME_EVENT, { tenantId: tenant.id, tenantName: tenant.name } satisfies BillingWelcomePayload),
      );
    }

    if (fresh.subscription) await applySubscriptionSnapshot(tx, tenant.id, fresh.subscription, now);
    if (fresh.invoice && fresh.invoice.status !== "draft") await upsertInvoice(tx, tenant.id, fresh.invoice);

    if (event.type === "invoice.payment_failed" || event.type === "checkout.session.async_payment_failed") {
      const payUrl = fresh.invoice?.hostedUrl ?? null;
      outboxEventIds.push(
        await addOutbox(tx, BILLING_PAYMENT_FAILED_EVENT, {
          tenantId: tenant.id,
          tenantName: tenant.name,
          payUrl,
        } satisfies BillingPaymentFailedPayload),
      );
    }
    if (event.type === "checkout.session.async_payment_failed") {
      outboxEventIds.push(
        await addOutbox(tx, BILLING_ADMIN_ALERT_EVENT, {
          tenantId: tenant.id,
          tenantName: tenant.name,
          kind: "SEPA_FAILED",
        } satisfies BillingAdminAlertPayload),
      );
    }
    const riskKind = RISK_ALERTS[event.type];
    if (riskKind) {
      outboxEventIds.push(
        await addOutbox(tx, BILLING_ADMIN_ALERT_EVENT, {
          tenantId: tenant.id,
          tenantName: tenant.name,
          kind: riskKind,
        } satisfies BillingAdminAlertPayload),
      );
    }
    return outboxEventIds;
  });

  if (result === null) return { status: "duplicate", outboxEventIds: [] };
  return { status: "processed", tenantId: tenant.id, outboxEventIds: result };
}
