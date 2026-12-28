import { getSystemDb, getTenantDb, type Prisma } from "@cubierto/db";
import { reportException } from "@/observability/report";
import { buildCheckoutPlan, checkoutRequestSchema, type CheckoutRequest } from "../domain/plan";
import { fullSetupCents, type SetupPriceError } from "../domain/setup-price";
import { isLiveSubscriptionStatus } from "../domain/state";
import { billingAppUrl, PLAN_SETTINGS_PATH, type BillingDeps } from "./deps";

/**
 * BILL-02 y BILL-03 · Enlace de pago del alta. El superadmin elige módulos (y si es piloto); se
 * crea el `Customer` de Stripe si no existe y una sesión de Checkout en modo suscripción con las
 * cuotas, el alta como pago único, IVA 21 %, tarjeta y SEPA, en español. Caduca a las 24 h: el
 * superadmin o el OWNER generan otro con lo mismo que se eligió.
 *
 * Las llamadas a Stripe van fuera de toda transacción y con clave de idempotencia (05-pagos §9).
 * Nada se activa aquí: los módulos se activan al llegar el webhook (BILL-08).
 */

export const CHECKOUT_TTL_MS = 24 * 60 * 60 * 1000;

export interface BillingDetails {
  name: string | null;
  taxId: string | null;
}

export type CheckoutResult =
  | { ok: true; checkoutId: string; url: string; expiresAt: Date }
  | {
      ok: false;
      code: "MODULES_REQUIRED" | "PILOT_NEEDS_PACK" | SetupPriceError | "ALREADY_SUBSCRIBED" | "NO_PENDING_CHECKOUT" | "STRIPE_ERROR";
    };

async function ensureCustomer(
  tenantId: string,
  details: BillingDetails,
  deps: BillingDeps,
): Promise<string> {
  const system = getSystemDb();
  const tenant = await system.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { name: true, stripeCustomerId: true },
  });
  if (tenant.stripeCustomerId) return tenant.stripeCustomerId;

  // Email de facturación: el del responsable invitado en el alta (PLT-01). Se cambia en el portal.
  const invitation = await getTenantDb(tenantId).invitation.findFirst({
    where: { role: "OWNER" },
    orderBy: { createdAt: "desc" },
    select: { email: true },
  });

  const customer = await deps.gateway.createCustomer(
    {
      tenantId,
      name: details.name ?? tenant.name,
      email: invitation?.email ?? null,
      taxId: details.taxId,
    },
    // Una sola clave por local: un doble clic no crea dos clientes en Stripe.
    `customer:${tenantId}`,
  );
  // Solo si sigue vacío: dos peticiones a la vez guardan el mismo cliente (misma clave de idempotencia).
  await system.tenant.updateMany({
    where: { id: tenantId, stripeCustomerId: null },
    data: { stripeCustomerId: customer.id, billingName: details.name, billingTaxId: details.taxId },
  });
  return customer.id;
}

/** Caduca en Stripe las sesiones abiertas anteriores: nunca hay dos enlaces de pago válidos a la vez. */
export async function closeOpenCheckouts(tenantId: string, deps: BillingDeps): Promise<void> {
  const db = getTenantDb(tenantId);
  const open = await db.billingCheckout.findMany({ where: { status: "OPEN" }, select: { id: true, stripeSessionId: true } });
  for (const checkout of open) {
    if (checkout.stripeSessionId) await deps.gateway.expireCheckoutSession(checkout.stripeSessionId);
    await db.billingCheckout.update({ where: { id: checkout.id }, data: { status: "EXPIRED" } });
  }
}

/** El descuento del alta tal como se guarda en el enlace y en la auditoría (BILL-11). */
export function discountRequest(discount: { totalCents: number; fullCents: number } | null): { setupCents?: number; setupFullCents?: number } {
  return discount ? { setupCents: discount.totalCents, setupFullCents: discount.fullCents } : {};
}

export async function startCheckout(
  input: { tenantId: string; request: CheckoutRequest; details?: BillingDetails; actorUserId: string | null },
  deps: BillingDeps,
): Promise<CheckoutResult> {
  const { tenantId } = input;
  const planResult = buildCheckoutPlan(input.request);
  if (!planResult.ok) return planResult;
  const plan = planResult.value;
  const db = getTenantDb(tenantId);

  const subscription = await db.subscription.findFirst({ select: { stripeStatus: true } });
  if (subscription && isLiveSubscriptionStatus(subscription.stripeStatus)) return { ok: false, code: "ALREADY_SUBSCRIBED" };

  const now = deps.now();
  const request = { modules: plan.modules, pilot: input.request.pilot, ...discountRequest(plan.setupDiscount) } satisfies CheckoutRequest;

  try {
    await closeOpenCheckouts(tenantId, deps);
    const checkout = await db.billingCheckout.create({
      data: { tenantId, request: request as unknown as Prisma.InputJsonValue, createdByUserId: input.actorUserId },
      select: { id: true },
    });
    const customerId = await ensureCustomer(tenantId, input.details ?? { name: null, taxId: null }, deps);
    const session = await deps.gateway.createCheckoutSession(
      {
        customerId,
        tenantId,
        checkoutId: checkout.id,
        plan,
        successUrl: billingAppUrl(`${PLAN_SETTINGS_PATH}?pago=ok`),
        cancelUrl: billingAppUrl(`${PLAN_SETTINGS_PATH}?pago=cancelado`),
        expiresAt: new Date(now.getTime() + CHECKOUT_TTL_MS),
      },
      `checkout:${checkout.id}`,
    );
    await db.$tenantTransaction(async (tx) => {
      await tx.billingCheckout.update({
        where: { id: checkout.id },
        data: { stripeSessionId: session.id, url: session.url, expiresAt: session.expiresAt },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: input.actorUserId,
          action: "billing.checkout_created",
          data: { checkoutId: checkout.id, modules: plan.modules, setup: plan.setupKey, coupon: plan.couponId, ...discountRequest(plan.setupDiscount) },
        },
      });
    });
    return { ok: true, checkoutId: checkout.id, url: session.url, expiresAt: session.expiresAt };
  } catch (error) {
    // Queda abierto y sin enlace: el panel y el superadmin pueden reintentarlo con lo mismo que se eligió.
    reportException(error, { tenantId, tags: { billing: "checkout" } });
    return { ok: false, code: "STRIPE_ERROR" };
  }
}

export interface PendingCheckout {
  id: string;
  url: string | null;
  expiresAt: Date | null;
  request: CheckoutRequest;
  expired: boolean;
}

/** El enlace de pago pendiente del local (el último abierto), aunque haya caducado. */
export async function findPendingCheckout(tenantId: string, now: Date): Promise<PendingCheckout | null> {
  const checkout = await getTenantDb(tenantId).billingCheckout.findFirst({
    where: { status: "OPEN", kind: "SIGNUP" },
    orderBy: { createdAt: "desc" },
    select: { id: true, url: true, expiresAt: true, request: true },
  });
  if (!checkout) return null;
  const parsed = checkoutRequestSchema.safeParse(checkout.request);
  if (!parsed.success) return null;
  return {
    id: checkout.id,
    url: checkout.url,
    expiresAt: checkout.expiresAt,
    request: parsed.data,
    expired: !checkout.url || !checkout.expiresAt || checkout.expiresAt.getTime() <= now.getTime(),
  };
}

/**
 * BILL-03: "Pagar" desde el panel o "Generar otro enlace" desde el superadmin. Si el enlace sigue
 * vigente lo devuelve; si ha caducado, crea otro con lo mismo que se eligió.
 */
export async function payPendingCheckout(tenantId: string, actorUserId: string | null, deps: BillingDeps): Promise<CheckoutResult> {
  const pending = await findPendingCheckout(tenantId, deps.now());
  if (!pending) return { ok: false, code: "NO_PENDING_CHECKOUT" };
  if (!pending.expired && pending.url && pending.expiresAt) {
    return { ok: true, checkoutId: pending.id, url: pending.url, expiresAt: pending.expiresAt };
  }
  return startCheckout({ tenantId, request: pending.request, actorUserId }, deps);
}

/** ¿Hay un alta de la web pagada por domiciliación que el banco aún no ha confirmado? (BILL-04) */
export async function hasSiteSetupProcessing(tenantId: string): Promise<boolean> {
  return (await getTenantDb(tenantId).billingCheckout.count({ where: { kind: "SITE_SETUP", status: "PROCESSING" } })) > 0;
}

export interface SiteSetupLink {
  url: string;
  expiresAt: Date;
  /** Lo que se paga con este enlace, con IVA. */
  setupCents: number;
}

/** Total con IVA de un enlace del alta de la web, con su descuento si lo lleva. */
export function siteSetupCents(request: unknown): number {
  const parsed = checkoutRequestSchema.safeParse(request);
  return (parsed.success ? parsed.data.setupCents : undefined) ?? fullSetupCents("site_setup");
}

/** Enlace vigente del alta de la web, para la ficha del superadmin y para el panel del local. */
export async function findSiteSetupLink(tenantId: string, now: Date): Promise<SiteSetupLink | null> {
  const checkout = await getTenantDb(tenantId).billingCheckout.findFirst({
    where: { kind: "SITE_SETUP", status: "OPEN", url: { not: null }, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { url: true, expiresAt: true, request: true },
  });
  return checkout?.url && checkout.expiresAt
    ? { url: checkout.url, expiresAt: checkout.expiresAt, setupCents: siteSetupCents(checkout.request) }
    : null;
}

/** BILL-07: sesión de un solo uso del portal de cliente de Stripe. null si el local aún no es cliente. */
export async function openCustomerPortal(tenantId: string, deps: BillingDeps): Promise<{ url: string } | null> {
  const tenant = await getSystemDb().tenant.findUnique({ where: { id: tenantId }, select: { stripeCustomerId: true } });
  if (!tenant?.stripeCustomerId) return null;
  return deps.gateway.createPortalSession({ customerId: tenant.stripeCustomerId, returnUrl: billingAppUrl(PLAN_SETTINGS_PATH) });
}
