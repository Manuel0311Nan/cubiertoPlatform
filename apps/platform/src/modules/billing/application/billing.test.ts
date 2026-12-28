import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createTenant } from "@/modules/tenancy/application/create-tenant";
import { createTenantSchema } from "@/modules/tenancy/domain/create-tenant";
import { defaultOutboxDeps, dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import type { EmailMessage } from "@/modules/notifications/domain/email";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { BillingEvent } from "../domain/events";
import type { SubscriptionSnapshot } from "../domain/snapshots";
import { getTenantBillingAdmin, setModuleOverride } from "./admin";
import { findPendingCheckout, payPendingCheckout, startCheckout } from "./checkout";
import { runBillingDailyTasks } from "./daily";
import type { BillingDeps } from "./deps";
import { FakeBillingGateway } from "./fake-gateway";
import { getBillingBanner, getBillingOverview } from "./overview";
import { handleBillingEvent } from "./webhook";

const tenantIds: string[] = [];
const eventIds: string[] = [];
let actorId = "";
let gateway: FakeBillingGateway;
let clock = new Date("2027-01-15T10:00:00Z");
const deps = (): BillingDeps => ({ gateway, now: () => clock });

const DAY = 86_400_000;

function packSubscription(overrides: Partial<SubscriptionSnapshot> = {}): Omit<SubscriptionSnapshot, "id" | "customerId"> {
  return {
    status: "trialing",
    currentPeriodEnd: new Date(clock.getTime() + 30 * DAY),
    cancelAtPeriodEnd: false,
    trialEnd: new Date(clock.getTime() + 30 * DAY),
    items: [{ stripeItemId: "si_pack", lookupKey: "pack_monthly", unitAmountCents: 7900, quantity: 1 }],
    discount: null,
    paymentMethod: { type: "card", brand: "visa", last4: "4242" },
    ...overrides,
  };
}

async function newTenant(billing: "stripe" | "pilot" | "free" = "stripe", modules = ["SITE", "MENU", "RESERVATIONS"]) {
  const suffix = uniqueSuffix();
  const input = createTenantSchema.parse({
    name: `Bar ${suffix}`,
    slug: `bar-bill-${suffix}`,
    ownerEmail: `duena-${suffix}@cubierto.test`,
    modules,
    reason: billing === "free" ? "Cortesía" : "",
    billing,
  });
  const result = await createTenant(input, actorId);
  if (!result.ok) throw new Error("No se creó");
  tenantIds.push(result.tenantId);
  return result.tenantId;
}

let eventCounter = 0;
function event(type: string, ids: Partial<BillingEvent>): BillingEvent {
  eventCounter += 1;
  const id = `evt_test_${uniqueSuffix()}_${eventCounter}`;
  eventIds.push(id);
  return { id, type, customerId: null, subscriptionId: null, invoiceId: null, checkoutSessionId: null, chargeId: null, ...ids };
}

/** Alta con pago completa: Checkout, pago y webhook de checkout.session.completed. */
async function paidTenant(subscription = packSubscription()) {
  const tenantId = await newTenant();
  const checkout = await startCheckout({ tenantId, request: { modules: ["SITE", "MENU", "RESERVATIONS"], pilot: false }, actorUserId: actorId }, deps());
  if (!checkout.ok) throw new Error(checkout.code);
  const session = [...gateway.sessions.values()].find((s) => s.url === checkout.url)!;
  const ids = gateway.completeSession(session.id, subscription);
  const outcome = await handleBillingEvent(event("checkout.session.completed", { checkoutSessionId: session.id, customerId: ids.customerId }), deps());
  return { tenantId, ...ids, outcome };
}

async function modules(tenantId: string) {
  const rows = await getTenantDb(tenantId).tenantModule.findMany({ orderBy: { module: "asc" }, select: { module: true, status: true } });
  return Object.fromEntries(rows.map((row) => [row.module, row.status]));
}

beforeAll(async () => {
  requireTestDatabase();
  process.env.BETTER_AUTH_URL ??= "http://app.localhost:3000";
  const actor = await getSystemDb().user.create({ data: { email: `admin-bill-${uniqueSuffix()}@cubierto.test`, isSuperadmin: true } });
  actorId = actor.id;
});

beforeEach(() => {
  gateway = new FakeBillingGateway();
  clock = new Date("2027-01-15T10:00:00Z");
});

afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.processedWebhook.deleteMany({ where: { id: { in: eventIds } } });
  await db.billingInvoice.deleteMany({ where });
  await db.billingCheckout.deleteMany({ where });
  await db.subscription.deleteMany({ where });
  await db.auditLog.deleteMany({ where });
  await db.outboxEvent.deleteMany({ where });
  await db.invitation.deleteMany({ where });
  await db.tenantModule.deleteMany({ where });
  await db.venue.deleteMany({ where });
  await db.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  await db.user.delete({ where: { id: actorId } });
  await disconnectDb();
});

describe("BILL-03 · enlace de pago del alta", () => {
  test("BILL-03: con pago, el alta no activa módulos; crea el cliente y un Checkout de 24 h con lo elegido", async () => {
    const tenantId = await newTenant("pilot");
    expect(await getTenantDb(tenantId).tenantModule.count()).toBe(0);

    const result = await startCheckout({ tenantId, request: { modules: ["SITE", "MENU", "RESERVATIONS"], pilot: true }, actorUserId: actorId }, deps());
    if (!result.ok) throw new Error(result.code);
    expect(result.expiresAt.getTime() - clock.getTime()).toBe(DAY);

    const tenant = await getSystemDb().tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenant.stripeCustomerId).toMatch(/^cus_fake_/);
    const session = [...gateway.sessions.values()][0]!;
    expect(session.input).toMatchObject({ plan: { plan: "PACK", setupKey: "pilot_setup", couponId: "pilot_10", trialDays: 30 } });
    expect(gateway.idempotencyKeys).toEqual([`customer:${tenantId}`, `checkout:${result.checkoutId}`]);
    // Volver de Checkout no activa nada (05-pagos §4): solo el webhook.
    expect(await getTenantDb(tenantId).tenantModule.count()).toBe(0);
    expect(await getBillingBanner(tenantId, clock)).toEqual({ kind: "PAYMENT_PENDING" });
  });

  test("BILL-03: 'Pagar' reutiliza el enlace vigente y, si caducó, genera otro igual y cierra el anterior", async () => {
    const tenantId = await newTenant();
    const first = await startCheckout({ tenantId, request: { modules: ["MENU"], pilot: false }, actorUserId: actorId }, deps());
    if (!first.ok) throw new Error(first.code);

    const again = await payPendingCheckout(tenantId, null, deps());
    expect(again).toMatchObject({ ok: true, url: first.url });

    clock = new Date(clock.getTime() + DAY + 1000);
    const renewed = await payPendingCheckout(tenantId, null, deps());
    if (!renewed.ok) throw new Error(renewed.code);
    expect(renewed.url).not.toBe(first.url);
    expect(gateway.sessions.size).toBe(2);
    expect(gateway.customers.size).toBe(1);
    const pending = await findPendingCheckout(tenantId, clock);
    expect(pending).toMatchObject({ id: renewed.checkoutId, expired: false, request: { modules: ["MENU"], pilot: false } });
    expect(await getTenantDb(tenantId).billingCheckout.count({ where: { status: "OPEN" } })).toBe(1);
  });

  test("BILL-03: si Stripe falla, el enlace queda pendiente y se puede reintentar", async () => {
    const tenantId = await newTenant();
    gateway.failNextCheckout = true;
    const failed = await startCheckout({ tenantId, request: { modules: ["MENU"], pilot: false }, actorUserId: actorId }, deps());
    expect(failed).toEqual({ ok: false, code: "STRIPE_ERROR" });
    expect(await findPendingCheckout(tenantId, clock)).toMatchObject({ expired: true });
    expect(await payPendingCheckout(tenantId, null, deps())).toMatchObject({ ok: true });
  });
});

describe("BILL-08 · webhooks", () => {
  test("BILL-08: checkout.session.completed activa los módulos, guarda la suscripción y escribe el email de bienvenida", async () => {
    const { tenantId, outcome } = await paidTenant();
    expect(outcome).toMatchObject({ status: "processed", tenantId });
    expect(await modules(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    const db = getTenantDb(tenantId);
    expect(await db.subscription.findFirst()).toMatchObject({ stripeStatus: "trialing", plan: "PACK", pastDueSince: null });
    expect(await db.billingCheckout.findFirst()).toMatchObject({ status: "COMPLETED" });
    const events = await db.outboxEvent.findMany({ where: { type: "billing.welcome" } });
    expect(events.map((e) => e.id)).toEqual(outcome.outboxEventIds);
  });

  test("BILL-03: el email de bienvenida llega al responsable (aún sin aceptar la invitación, a su email invitado)", async () => {
    const { tenantId, outcome } = await paidTenant();
    const sent: EmailMessage[] = [];
    const result = await dispatchOutboxEvent(outcome.outboxEventIds[0]!, { ...defaultOutboxDeps(), email: { send: async (m) => void sent.push(m) } });
    expect(result.status).toBe("SENT");
    const invitation = await getTenantDb(tenantId).invitation.findFirstOrThrow();
    expect(sent).toEqual([expect.objectContaining({ to: invitation.email, subject: expect.stringContaining("activo") })]);
  });

  test("BILL-08: el mismo event.id dos veces → un solo cambio", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant();
    const once = event("customer.subscription.updated", { subscriptionId, customerId });
    gateway.subscriptions.get(subscriptionId)!.status = "past_due";
    expect((await handleBillingEvent(once, deps())).status).toBe("processed");
    const before = await getTenantDb(tenantId).subscription.findFirstOrThrow();

    clock = new Date(clock.getTime() + 3 * DAY);
    expect((await handleBillingEvent(once, deps())).status).toBe("duplicate");
    const after = await getTenantDb(tenantId).subscription.findFirstOrThrow();
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.pastDueSince).toEqual(before.pastDueSince);
  });

  test("BILL-08: eventos desordenados → estado final correcto (siempre se lee el estado actual de Stripe)", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant();
    // En Stripe ya ha terminado la prueba y la suscripción está activa; llegan los eventos al revés.
    Object.assign(gateway.subscriptions.get(subscriptionId)!, { status: "active", trialEnd: null });
    await handleBillingEvent(event("customer.subscription.updated", { subscriptionId, customerId }), deps());
    await handleBillingEvent(event("customer.subscription.created", { subscriptionId, customerId }), deps());
    expect(await getTenantDb(tenantId).subscription.findFirst()).toMatchObject({ stripeStatus: "active", trialEnd: null });
    expect(await modules(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-09 / BILL-10: invoice.payment_failed → PAST_DUE, factura en el panel y email; invoice.paid lo devuelve a ACTIVE", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant(packSubscription({ status: "active", trialEnd: null }));
    gateway.subscriptions.get(subscriptionId)!.status = "past_due";
    gateway.invoices.set("in_failed", {
      id: "in_failed",
      customerId,
      subscriptionId,
      number: "CUB-0002",
      status: "open",
      totalCents: 9559,
      taxCents: 1659,
      hostedUrl: "https://invoice.stripe.test/in_failed",
      pdfUrl: null,
      issuedAt: clock,
    });
    const failed = await handleBillingEvent(event("invoice.payment_failed", { invoiceId: "in_failed", customerId }), deps());
    expect(await modules(tenantId)).toEqual({ SITE: "PAST_DUE", MENU: "PAST_DUE", RESERVATIONS: "PAST_DUE" });
    const db = getTenantDb(tenantId);
    const outbox = await db.outboxEvent.findMany({ where: { id: { in: failed.outboxEventIds } } });
    expect(outbox).toEqual([expect.objectContaining({ type: "billing.payment_failed", payload: expect.objectContaining({ payUrl: "https://invoice.stripe.test/in_failed" }) })]);
    expect(await getBillingBanner(tenantId, clock)).toMatchObject({ kind: "PAST_DUE", payUrl: "https://invoice.stripe.test/in_failed" });

    gateway.subscriptions.get(subscriptionId)!.status = "active";
    gateway.invoices.get("in_failed")!.status = "paid";
    await handleBillingEvent(event("invoice.paid", { invoiceId: "in_failed", customerId }), deps());
    expect(await modules(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    expect((await db.subscription.findFirstOrThrow()).pastDueSince).toBeNull();
    const overview = await getBillingOverview(tenantId, clock);
    expect(overview.invoices.map((i) => [i.number, i.status])).toEqual([
      ["CUB-0002", "paid"],
    ]);
    expect(await getBillingBanner(tenantId, clock)).toBeNull();
  });

  test("BILL-08: un evento de un cliente que no es de ningún local se ignora sin efectos", async () => {
    gateway.subscriptions.set("sub_other", { id: "sub_other", customerId: "cus_unknown", ...packSubscription() });
    const outcome = await handleBillingEvent(event("customer.subscription.updated", { subscriptionId: "sub_other", customerId: "cus_unknown" }), deps());
    expect(outcome.status).toBe("ignored");
  });

  test("BILL-08: una disputa avisa al superadmin (el cliente sale del cargo) y no cambia los módulos", async () => {
    const { tenantId, customerId } = await paidTenant(packSubscription({ status: "active", trialEnd: null }));
    gateway.charges.set("ch_disputed", customerId);
    const outcome = await handleBillingEvent(event("charge.dispute.created", { chargeId: "ch_disputed" }), deps());
    expect(outcome.status).toBe("processed");
    const alerts = await getTenantDb(tenantId).outboxEvent.findMany({ where: { type: "billing.admin_alert" }, select: { payload: true } });
    expect(alerts.map((a) => (a.payload as { kind: string }).kind)).toEqual(["DISPUTE"]);
    expect(await modules(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-08: devolución y aviso de fraude también avisan; un cargo sin cliente de la plataforma se ignora", async () => {
    const { tenantId, customerId } = await paidTenant(packSubscription({ status: "active", trialEnd: null }));
    gateway.charges.set("ch_warned", customerId);
    await handleBillingEvent(event("charge.refunded", { chargeId: "ch_refunded", customerId }), deps());
    await handleBillingEvent(event("radar.early_fraud_warning.created", { chargeId: "ch_warned" }), deps());
    const alerts = await getTenantDb(tenantId).outboxEvent.findMany({ where: { type: "billing.admin_alert" }, orderBy: { createdAt: "asc" }, select: { payload: true } });
    expect(alerts.map((a) => (a.payload as { kind: string }).kind)).toEqual(["REFUND", "FRAUD_WARNING"]);

    gateway.charges.set("ch_guest", null);
    const outcome = await handleBillingEvent(event("charge.dispute.created", { chargeId: "ch_guest" }), deps());
    expect(outcome.status).toBe("ignored");
  });

  test("BILL-02: customer.updated refresca la razón social y el NIF que enseña el panel", async () => {
    const { tenantId, customerId } = await paidTenant();
    Object.assign(gateway.customers.get(customerId)!, { name: "Bar Pepe SL", taxId: "B12345674" });
    await handleBillingEvent(event("customer.updated", { customerId }), deps());
    expect(await getBillingOverview(tenantId, clock)).toMatchObject({ billingName: "Bar Pepe SL", billingTaxId: "B12345674" });
  });

  test("BILL-10: el panel muestra la cuota con IVA y el descuento del piloto", async () => {
    const { tenantId } = await paidTenant(
      packSubscription({ discount: { couponId: "pilot_10", percentOff: 10, end: new Date(clock.getTime() + 365 * DAY).toISOString() } }),
    );
    const { subscription } = await getBillingOverview(tenantId, clock);
    expect(subscription).toMatchObject({ plan: "PACK", monthlyCents: 7110, monthlyWithVatCents: 8603, modules: ["SITE", "MENU", "RESERVATIONS"] });
    expect(subscription?.nextChargeAt).toEqual(new Date(clock.getTime() + 30 * DAY));
  });
});

describe("BILL-09 · impagos y periodo de gracia", () => {
  test("BILL-09: 15 días en PAST_DUE → SUSPENDED con aviso al superadmin; un pago lo devuelve a ACTIVE", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant(packSubscription({ status: "active", trialEnd: null }));
    gateway.subscriptions.get(subscriptionId)!.status = "past_due";
    await handleBillingEvent(event("customer.subscription.updated", { subscriptionId, customerId }), deps());
    expect(await modules(tenantId)).toEqual({ SITE: "PAST_DUE", MENU: "PAST_DUE", RESERVATIONS: "PAST_DUE" });

    await runBillingDailyTasks(new Date(clock.getTime() + 14 * DAY));
    expect(await modules(tenantId)).toEqual({ SITE: "PAST_DUE", MENU: "PAST_DUE", RESERVATIONS: "PAST_DUE" });

    const result = await runBillingDailyTasks(new Date(clock.getTime() + 15 * DAY));
    expect(result.suspended).toBeGreaterThanOrEqual(1);
    expect(await modules(tenantId)).toEqual({ SITE: "SUSPENDED", MENU: "SUSPENDED", RESERVATIONS: "SUSPENDED" });
    expect(await getTenantDb(tenantId).outboxEvent.count({ where: { type: "billing.admin_alert" } })).toBe(1);

    clock = new Date(clock.getTime() + 16 * DAY);
    gateway.subscriptions.get(subscriptionId)!.status = "active";
    await handleBillingEvent(event("customer.subscription.updated", { subscriptionId, customerId }), deps());
    expect(await modules(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-09: un módulo suspendido a mano por el superadmin no lo reactiva el pago", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant();
    expect(await setModuleOverride({ tenantId, module: "MENU", action: "SUSPEND", reason: "", actorUserId: actorId })).toEqual({
      ok: false,
      code: "REASON_REQUIRED",
    });
    await setModuleOverride({ tenantId, module: "MENU", action: "SUSPEND", reason: "Prueba de soporte", actorUserId: actorId });
    await handleBillingEvent(event("customer.subscription.updated", { subscriptionId, customerId }), deps());
    expect(await modules(tenantId)).toMatchObject({ MENU: "SUSPENDED", SITE: "ACTIVE" });

    await setModuleOverride({ tenantId, module: "MENU", action: "RELEASE", reason: null, actorUserId: actorId, now: clock });
    expect(await modules(tenantId)).toMatchObject({ MENU: "ACTIVE" });
    const audit = await getTenantDb(tenantId).auditLog.findMany({ where: { action: "module.override" } });
    expect(audit).toHaveLength(2);
  });

  test("PLT-09: la ficha del superadmin enseña el plan, la cuota y la última factura", async () => {
    const { tenantId } = await paidTenant();
    const data = await getTenantBillingAdmin(tenantId, clock);
    expect(data).toMatchObject({
      stripeStatus: "trialing",
      subscription: { plan: "PACK", monthlyCents: 7900 },
      lastInvoice: null,
      pendingCheckout: null,
    });
  });
});

describe("aislamiento", () => {
  test("aislamiento: el OWNER del tenant B no ve facturas ni plan del tenant A", async () => {
    const a = await paidTenant();
    await handleBillingEvent(event("invoice.paid", { invoiceId: a.invoiceId, customerId: a.customerId }), deps());
    const b = await newTenant();
    expect((await getBillingOverview(a.tenantId, clock)).invoices).toHaveLength(1);
    const fromB = await getBillingOverview(b, clock);
    expect(fromB.invoices).toEqual([]);
    expect(fromB.subscription).toBeNull();
    const dbB = getTenantDb(b);
    expect(await dbB.billingInvoice.count()).toBe(0);
    expect(await dbB.subscription.count()).toBe(0);
    expect(await dbB.billingCheckout.count()).toBe(0);
  });
});
