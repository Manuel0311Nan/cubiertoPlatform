import { claimWebhookEvent, getSystemDb, getTenantDb, type TenantTransaction } from "@cubierto/db";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { reportException } from "@/observability/report";
import {
  BILLING_ADMIN_ALERT_EVENT,
  BILLING_SITE_ADDED_EVENT,
  BILLING_SITE_SETUP_LINK_EVENT,
  type BillingAdminAlertPayload,
  type BillingAlertKind,
  type BillingEvent,
  type BillingSiteAddedPayload,
  type BillingSiteSetupLinkPayload,
} from "../domain/events";
import { monthlyCentsFor, monthlyKeysFor, nextPeriodModules, planAddSite, type SiteSetupError } from "../domain/changes";
import type { CheckoutSessionSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import { fullSetupCents, resolveSetupPrice, type SetupPriceError } from "../domain/setup-price";
import { billedModules, isLiveSubscriptionStatus } from "../domain/state";
import { localSnapshot, planState, readLive } from "./changes";
import { CHECKOUT_TTL_MS, closeOpenCheckouts, discountRequest, findSiteSetupLink, hasSiteSetupProcessing, type SiteSetupLink } from "./checkout";
import { billingAppUrl, PLAN_SETTINGS_PATH, type BillingDeps } from "./deps";
import { addOutbox } from "./outbox-events";
import { applySubscriptionSnapshot } from "./sync";
import type { WebhookOutcome } from "./webhook";

/**
 * BILL-04 · "Añadir la web" a un local que ya paga carta o reservas. El superadmin genera un enlace
 * de pago único con el alta (`site_setup`, 299 € IVA incluido). Al confirmarse el pago, el webhook
 * suma la web a la suscripción que ya tiene, prorrateada como cualquier otro módulo, o la pasa al
 * pack si con ella tiene los tres (BILL-05). Nada se activa antes de que el dinero esté confirmado:
 * con domiciliación, eso tarda unos días (`PROCESSING`).
 */

type StartError = SiteSetupError | SetupPriceError | "NO_SUBSCRIPTION" | "SITE_PAYMENT_PROCESSING" | "STRIPE_ERROR";

export type SiteSetupResult =
  | { ok: true; checkoutId: string; url: string; emailEventId: string | null }
  | { ok: false; code: StartError };

export async function startSiteSetup(
  input: { tenantId: string; actorUserId: string; sendEmail: boolean; setupCents?: number },
  deps: BillingDeps,
): Promise<SiteSetupResult> {
  const { tenantId, actorUserId } = input;
  const price = resolveSetupPrice(["SITE"], input.setupCents);
  if (!price.ok) return price;
  // Gratis no hay nada que pagar: va por `addSiteForFree`, que confirma antes la cuota nueva.
  if (price.key === null) return { ok: false, code: "SETUP_INVALID" };
  const db = getTenantDb(tenantId);
  const [live, tenant] = await Promise.all([
    readLive(tenantId),
    getSystemDb().tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, stripeCustomerId: true } }),
  ]);
  const customerId = tenant.stripeCustomerId;
  if (!live || !customerId) return { ok: false, code: "NO_SUBSCRIPTION" };
  if (await hasSiteSetupProcessing(tenantId)) {
    return { ok: false, code: "SITE_PAYMENT_PROCESSING" };
  }

  try {
    const fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
    const now = deps.now();
    const plan = planAddSite(await planState(tenantId, fresh), now);
    if (!plan.ok) return plan;

    if (await hasJustPaid(tenantId, deps)) return { ok: false, code: "SITE_PAYMENT_PROCESSING" };
    await closeOpenCheckouts(tenantId, deps);

    const checkout = await db.billingCheckout.create({
      data: { tenantId, kind: "SITE_SETUP", request: { modules: ["SITE"], pilot: false, ...discountRequest(price.discount) }, createdByUserId: actorUserId },
      select: { id: true },
    });
    const session = await deps.gateway.createSiteSetupSession(
      {
        customerId,
        tenantId,
        checkoutId: checkout.id,
        setupUnitCents: price.unitCents,
        successUrl: billingAppUrl(`${PLAN_SETTINGS_PATH}?pago=web`),
        cancelUrl: billingAppUrl(`${PLAN_SETTINGS_PATH}?pago=web-cancelado`),
        expiresAt: new Date(now.getTime() + CHECKOUT_TTL_MS),
      },
      `site-setup:${checkout.id}`,
    );
    const emailEventId = await db.$tenantTransaction(async (tx) => {
      await tx.billingCheckout.update({
        where: { id: checkout.id },
        data: { stripeSessionId: session.id, url: session.url, expiresAt: session.expiresAt },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId,
          action: "billing.site_setup_created",
          data: { checkoutId: checkout.id, items: plan.stripeKeys, emailed: input.sendEmail, ...discountRequest(price.discount) },
        },
      });
      return input.sendEmail
        ? addOutbox(tx, BILLING_SITE_SETUP_LINK_EVENT, {
            tenantId,
            tenantName: tenant.name,
            checkoutId: checkout.id,
          } satisfies BillingSiteSetupLinkPayload)
        : null;
    });
    return { ok: true, checkoutId: checkout.id, url: session.url, emailEventId };
  } catch (error) {
    reportException(error, { tenantId, tags: { billing: "site-setup" } });
    return { ok: false, code: "STRIPE_ERROR" };
  }
}

/** Acaba de pagar el enlace anterior y el webhook aún no ha llegado: otro enlace sería cobrar dos veces. */
async function hasJustPaid(tenantId: string, deps: BillingDeps): Promise<boolean> {
  const open = await getTenantDb(tenantId).billingCheckout.findMany({
    where: { kind: "SITE_SETUP", status: "OPEN", stripeSessionId: { not: null } },
    select: { stripeSessionId: true },
  });
  for (const { stripeSessionId } of open) {
    const session = await deps.gateway.getCheckoutSession(stripeSessionId as string);
    if (session.status === "complete") return true;
  }
  return false;
}

/**
 * BILL-11 · Añade la web sin cobrar el alta: una oferta, o un local que ya la pagó y vuelve (BILL-05).
 * No hay nada que pagar, así que no pasa por Checkout: cambia la suscripción en el momento, con la
 * cuota prorrateada. Por eso quien llama pide antes confirmar que el local está de acuerdo.
 */
export async function addSiteForFree(
  input: { tenantId: string; actorUserId: string },
  deps: BillingDeps,
): Promise<{ ok: true; emailEventId: string } | { ok: false; code: StartError }> {
  const { tenantId, actorUserId } = input;
  const db = getTenantDb(tenantId);
  const [live, tenant] = await Promise.all([
    readLive(tenantId),
    getSystemDb().tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }),
  ]);
  if (!live) return { ok: false, code: "NO_SUBSCRIPTION" };
  if (await hasSiteSetupProcessing(tenantId)) return { ok: false, code: "SITE_PAYMENT_PROCESSING" };

  try {
    const fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
    const now = deps.now();
    const plan = planAddSite(await planState(tenantId, fresh), now);
    if (!plan.ok) return plan;
    if (await hasJustPaid(tenantId, deps)) return { ok: false, code: "SITE_PAYMENT_PROCESSING" };
    await closeOpenCheckouts(tenantId, deps);

    const updated = await deps.gateway.updateSubscriptionItems(
      { subscriptionId: fresh.id, current: fresh.items, targetKeys: plan.stripeKeys, prorate: true },
      `site-free:${fresh.id}:${fresh.items.map((item) => item.stripeItemId).join(",")}`,
    );
    const discount = discountRequest({ totalCents: 0, fullCents: fullSetupCents("site_setup") });
    const emailEventId = await db.$tenantTransaction(async (tx) => {
      const checkout = await tx.billingCheckout.create({
        data: {
          tenantId,
          kind: "SITE_SETUP",
          status: "COMPLETED",
          completedAt: now,
          request: { modules: ["SITE"], pilot: false, ...discount },
          createdByUserId: actorUserId,
        },
        select: { id: true },
      });
      await applySiteAdded(tx, { tenantId, checkoutId: checkout.id, actorUserId, updated, now, discount });
      return addOutbox(tx, BILLING_SITE_ADDED_EVENT, {
        tenantId,
        tenantName: tenant.name,
        monthlyCents: monthlyCentsFor(billedModules(updated.items)),
        free: true,
      } satisfies BillingSiteAddedPayload);
    });
    return { ok: true, emailEventId };
  } catch (error) {
    reportException(error, { tenantId, tags: { billing: "site-free" } });
    return { ok: false, code: "STRIPE_ERROR" };
  }
}

/** Deja la web como dice la suscripción nueva y lo registra. Una web en cortesía deja paso al cobro (05-pagos §5). */
async function applySiteAdded(
  tx: TenantTransaction,
  input: { tenantId: string; checkoutId: string; actorUserId: string | null; updated: SubscriptionSnapshot; now: Date; discount?: object },
): Promise<void> {
  const { tenantId, updated } = input;
  await tx.tenantModule.updateMany({
    where: { module: "SITE", status: "ACTIVE", overrideReason: { not: null } },
    data: { overrideReason: null },
  });
  await applySubscriptionSnapshot(tx, tenantId, updated, input.now);
  await tx.auditLog.create({
    data: {
      tenantId,
      actorUserId: input.actorUserId,
      action: "billing.site_added",
      data: { checkoutId: input.checkoutId, items: updated.items.map((item) => item.lookupKey), ...input.discount },
    },
  });
}

export type SiteSetupView =
  | { state: "PROCESSING" }
  | { state: "BLOCKED"; code: Exclude<SiteSetupError, "ALREADY_ACTIVE"> }
  | {
      state: "AVAILABLE";
      currentCents: number;
      monthlyCents: number;
      becomesPack: boolean;
      /** Ya tuvo la web: si pagó su alta, no debería pagarla otra vez (BILL-05). */
      hadSite: boolean;
      link: SiteSetupLink | null;
    };

/** Qué enseña "Añadir la web" en la ficha, sin llamar a Stripe. null si no hay plan de pago o ya tiene la web. */
export async function getSiteSetupView(tenantId: string, now: Date): Promise<SiteSetupView | null> {
  const live = await readLive(tenantId);
  if (!live) return null;
  const db = getTenantDb(tenantId);
  const state = await planState(tenantId, localSnapshot(live));
  const plan = planAddSite(state, now);
  if (!plan.ok && plan.code === "ALREADY_ACTIVE") return null;
  if (await hasSiteSetupProcessing(tenantId)) {
    return { state: "PROCESSING" };
  }
  if (!plan.ok) return { state: "BLOCKED", code: plan.code as Exclude<SiteSetupError, "ALREADY_ACTIVE"> };
  const [link, previous] = await Promise.all([
    findSiteSetupLink(tenantId, now),
    db.tenantModule.findFirst({ where: { module: "SITE", status: "CANCELED" }, select: { module: true } }),
  ]);
  return {
    state: "AVAILABLE",
    currentCents: monthlyCentsFor(nextPeriodModules(state, now)),
    monthlyCents: plan.monthlyCents,
    becomesPack: plan.becomesPack,
    hadSite: previous !== null,
    link,
  };
}

export interface SiteSetupRow {
  id: string;
  status: "OPEN" | "PROCESSING" | "COMPLETED" | "EXPIRED";
}

export async function findSiteSetup(tenantId: string, stripeSessionId: string): Promise<SiteSetupRow | null> {
  return getTenantDb(tenantId).billingCheckout.findFirst({
    where: { stripeSessionId, kind: "SITE_SETUP" },
    select: { id: true, status: true },
  });
}

/** La suscripción viva del local con la web ya dentro, o null si ya no hay ninguna a la que sumarla. */
async function addSiteToSubscription(tenantId: string, checkoutId: string, deps: BillingDeps): Promise<SubscriptionSnapshot | null> {
  const live = await readLive(tenantId);
  if (!live) return null;
  const fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
  if (!isLiveSubscriptionStatus(fresh.status)) return null;
  const billed = billedModules(fresh.items);
  // Un reintento del webhook puede encontrarla ya añadida: no se vuelve a pedir.
  if (billed.includes("SITE")) return fresh;
  return deps.gateway.updateSubscriptionItems(
    {
      subscriptionId: fresh.id,
      current: fresh.items,
      targetKeys: monthlyKeysFor([...billed, "SITE"] satisfies ModuleKeyValue[]),
      // Como cualquier módulo que se añade (05-pagos §4): el alta de la web no incluye el primer mes.
      prorate: true,
    },
    `site-setup-add:${checkoutId}:${fresh.items.map((item) => item.stripeItemId).join(",")}`,
  );
}

/**
 * Eventos `checkout.session.*` del pago del alta de la web. Manda el estado de pago leído de Stripe,
 * no el tipo de evento: `completed` con una domiciliación llega con el dinero aún sin confirmar.
 */
export async function handleSiteSetupPayment(
  input: { event: BillingEvent; tenant: { id: string; name: string }; setup: SiteSetupRow; session: CheckoutSessionSnapshot },
  deps: BillingDeps,
): Promise<WebhookOutcome> {
  const { event, tenant, setup, session } = input;
  const db = getTenantDb(tenant.id);
  const now = deps.now();
  const paid = session.paymentStatus === "paid";
  const failed = !paid && event.type === "checkout.session.async_payment_failed";
  // La llamada a Stripe va antes y fuera de la transacción. Si falla, 500 y Stripe reintenta el evento.
  const updated = paid && setup.status !== "COMPLETED" ? await addSiteToSubscription(tenant.id, setup.id, deps) : null;

  const outboxEventIds = await db.$tenantTransaction(async (tx) => {
    if (!(await claimWebhookEvent(tx, event.id, "stripe"))) return null;
    const alert = (kind: BillingAlertKind) =>
      addOutbox(tx, BILLING_ADMIN_ALERT_EVENT, { tenantId: tenant.id, tenantName: tenant.name, kind } satisfies BillingAdminAlertPayload);

    if (!paid) {
      // Nunca se pisa un pago ya aplicado ni un rechazo con un evento que llega tarde.
      const { count } = await tx.billingCheckout.updateMany({
        where: { id: setup.id, status: failed ? { in: ["OPEN", "PROCESSING"] } : "OPEN" },
        data: { status: failed ? "EXPIRED" : "PROCESSING" },
      });
      return failed && count > 0 ? [await alert("SITE_PAYMENT_FAILED")] : [];
    }

    const { count } = await tx.billingCheckout.updateMany({
      where: { id: setup.id, status: { not: "COMPLETED" } },
      data: { status: "COMPLETED", completedAt: now },
    });
    if (count === 0) return [];
    if (!updated) return [await alert("SITE_PAID_NOT_ADDED")];

    await applySiteAdded(tx, { tenantId: tenant.id, checkoutId: setup.id, actorUserId: null, updated, now });
    const monthlyCents = monthlyCentsFor(billedModules(updated.items));
    return [
      await addOutbox(tx, BILLING_SITE_ADDED_EVENT, {
        tenantId: tenant.id,
        tenantName: tenant.name,
        monthlyCents,
      } satisfies BillingSiteAddedPayload),
      await alert("SITE_PAID"),
    ];
  });
  if (outboxEventIds === null) return { status: "duplicate", outboxEventIds: [] };
  return { status: "processed", tenantId: tenant.id, outboxEventIds };
}
