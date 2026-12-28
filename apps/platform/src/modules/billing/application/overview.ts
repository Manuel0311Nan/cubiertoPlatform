import { getSystemDb, getTenantDb } from "@cubierto/db";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { invoiceTotals } from "../domain/amounts";
import type { DiscountSnapshot, PaymentMethodSnapshot, SubscriptionItemSnapshot } from "../domain/snapshots";
import { billedModules, isLiveSubscriptionStatus, PAST_DUE_GRACE_DAYS } from "../domain/state";
import { findPendingCheckout, type PendingCheckout } from "./checkout";

/**
 * BILL-10 · Ajustes → Plan y factura (D18), sin llamar a Stripe: todo sale de la copia que deja el
 * webhook (`Subscription`, `BillingInvoice`) y de los datos fiscales del local.
 */

export interface BillingInvoiceRow {
  id: string;
  number: string | null;
  status: string;
  totalCents: number;
  issuedAt: Date;
  pdfUrl: string | null;
  hostedUrl: string | null;
}

export interface SubscriptionView {
  status: string;
  plan: "PACK" | "MODULES";
  modules: ModuleKeyValue[];
  /** Cuota mensual sin IVA, ya con el cupón si lo hay. */
  monthlyCents: number;
  monthlyWithVatCents: number;
  /** Fecha del próximo cobro de la cuota: fin del mes incluido en el alta o del periodo pagado. */
  nextChargeAt: Date;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date;
  discount: DiscountSnapshot | null;
  paymentMethod: PaymentMethodSnapshot | null;
  pastDueSince: Date | null;
  /** Fin del periodo de gracia (BILL-09) si está sin pagar. */
  suspendsAt: Date | null;
}

export interface BillingOverview {
  subscription: SubscriptionView | null;
  pendingCheckout: PendingCheckout | null;
  invoices: BillingInvoiceRow[];
  /** Factura sin pagar para el botón "Pagar ahora" (BILL-09). */
  unpaidInvoice: BillingInvoiceRow | null;
  billingName: string | null;
  billingTaxId: string | null;
  isCustomer: boolean;
}

export function subscriptionView(row: {
  stripeStatus: string;
  plan: "PACK" | "MODULES";
  items: unknown;
  discount: unknown;
  paymentMethod: unknown;
  trialEnd: Date | null;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  pastDueSince: Date | null;
}, now: Date): SubscriptionView {
  const items = (Array.isArray(row.items) ? row.items : []) as SubscriptionItemSnapshot[];
  const discount = (row.discount ?? null) as DiscountSnapshot | null;
  const discountActive = discount?.percentOff && (!discount.end || Date.parse(discount.end) > now.getTime());
  const totals = invoiceTotals(
    items.map((item) => ({
      unitAmountCents: item.unitAmountCents,
      quantity: item.quantity,
      ...(discountActive && item.lookupKey === "pack_monthly" ? { percentOff: discount.percentOff ?? 0 } : {}),
    })),
  );
  const inTrial = row.trialEnd !== null && row.trialEnd.getTime() > now.getTime();
  return {
    status: row.stripeStatus,
    plan: row.plan,
    modules: billedModules(items),
    monthlyCents: totals.subtotalCents - totals.discountCents,
    monthlyWithVatCents: totals.totalCents,
    nextChargeAt: inTrial && row.trialEnd ? row.trialEnd : row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    currentPeriodEnd: row.currentPeriodEnd,
    discount: discountActive ? discount : null,
    paymentMethod: (row.paymentMethod ?? null) as PaymentMethodSnapshot | null,
    pastDueSince: row.pastDueSince,
    suspendsAt: row.pastDueSince ? new Date(row.pastDueSince.getTime() + PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000) : null,
  };
}

const INVOICE_SELECT = { id: true, number: true, status: true, totalCents: true, issuedAt: true, pdfUrl: true, hostedUrl: true } as const;

export async function getBillingOverview(tenantId: string, now: Date = new Date()): Promise<BillingOverview> {
  const db = getTenantDb(tenantId);
  const [subscription, invoices, pendingCheckout, tenant] = await Promise.all([
    db.subscription.findFirst(),
    db.billingInvoice.findMany({ where: { status: { not: "draft" } }, orderBy: { issuedAt: "desc" }, take: 36, select: INVOICE_SELECT }),
    findPendingCheckout(tenantId, now),
    getSystemDb().tenant.findUnique({ where: { id: tenantId }, select: { billingName: true, billingTaxId: true, stripeCustomerId: true } }),
  ]);
  const view = subscription && isLiveSubscriptionStatus(subscription.stripeStatus) ? subscriptionView(subscription, now) : null;
  return {
    subscription: view,
    pendingCheckout: view ? null : pendingCheckout,
    invoices,
    unpaidInvoice: invoices.find((invoice) => invoice.status === "open" && invoice.hostedUrl) ?? null,
    billingName: tenant?.billingName ?? null,
    billingTaxId: tenant?.billingTaxId ?? null,
    isCustomer: Boolean(tenant?.stripeCustomerId),
  };
}

export type BillingBanner =
  | { kind: "PAYMENT_PENDING" }
  | { kind: "PAST_DUE"; suspendsAt: Date | null; payUrl: string | null }
  | { kind: "SUSPENDED"; payUrl: string | null }
  | null;

/** Aviso en lo alto del panel (BILL-03 y BILL-09). Solo para el OWNER: STAFF no ve precios ni cobros. */
export async function getBillingBanner(tenantId: string, now: Date = new Date()): Promise<BillingBanner> {
  const db = getTenantDb(tenantId);
  const subscription = await db.subscription.findFirst({ select: { stripeStatus: true, pastDueSince: true } });
  if (subscription && isLiveSubscriptionStatus(subscription.stripeStatus)) {
    const { stripeStatus, pastDueSince } = subscription;
    if (!["past_due", "incomplete", "unpaid", "paused"].includes(stripeStatus)) return null;
    const unpaid = await db.billingInvoice.findFirst({
      where: { status: "open", hostedUrl: { not: null } },
      orderBy: { issuedAt: "desc" },
      select: { hostedUrl: true },
    });
    const payUrl = unpaid?.hostedUrl ?? null;
    const suspendsAt = pastDueSince ? new Date(pastDueSince.getTime() + PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000) : null;
    if (stripeStatus === "unpaid" || stripeStatus === "paused" || (suspendsAt && suspendsAt.getTime() < now.getTime())) {
      return { kind: "SUSPENDED", payUrl };
    }
    return { kind: "PAST_DUE", suspendsAt, payUrl };
  }
  const pending = await db.billingCheckout.findFirst({ where: { status: "OPEN", kind: "SIGNUP" }, select: { id: true } });
  return pending ? { kind: "PAYMENT_PENDING" } : null;
}
