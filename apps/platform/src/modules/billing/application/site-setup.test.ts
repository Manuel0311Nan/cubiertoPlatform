import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createTenant } from "@/modules/tenancy/application/create-tenant";
import { createTenantSchema } from "@/modules/tenancy/domain/create-tenant";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { defaultOutboxDeps, dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import type { EmailMessage } from "@/modules/notifications/domain/email";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { BillingEvent } from "../domain/events";
import type { SubscriptionItemSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import { getTenantBillingAdmin, setModuleOverride } from "./admin";
import { cancelPlan, getModuleOptions, scheduleRemoval } from "./changes";
import { findPendingCheckout, payPendingCheckout, startCheckout } from "./checkout";
import type { BillingDeps } from "./deps";
import { FakeBillingGateway } from "./fake-gateway";
import { getBillingBanner } from "./overview";
import { addSiteForFree, getSiteSetupView, startSiteSetup } from "./site-setup";
import { handleBillingEvent } from "./webhook";

const tenantIds: string[] = [];
const eventIds: string[] = [];
let actorId = "";
let gateway: FakeBillingGateway;
let clock = new Date("2027-03-01T10:00:00Z");
const deps = (): BillingDeps => ({ gateway, now: () => clock });

const DAY = 86_400_000;
const PERIOD_END = new Date("2027-03-31T10:00:00Z");

const ITEM: Record<string, SubscriptionItemSnapshot> = {
  menu_monthly: { stripeItemId: "si_menu", lookupKey: "menu_monthly", unitAmountCents: 2400, quantity: 1 },
  reservations_monthly: { stripeItemId: "si_res", lookupKey: "reservations_monthly", unitAmountCents: 4400, quantity: 1 },
  site_monthly: { stripeItemId: "si_site", lookupKey: "site_monthly", unitAmountCents: 3900, quantity: 1 },
  pack_monthly: { stripeItemId: "si_pack", lookupKey: "pack_monthly", unitAmountCents: 7900, quantity: 1 },
};

function subscription(keys: string[], overrides: Partial<SubscriptionSnapshot> = {}): Omit<SubscriptionSnapshot, "id" | "customerId"> {
  return {
    status: "active",
    currentPeriodEnd: PERIOD_END,
    cancelAtPeriodEnd: false,
    trialEnd: null,
    items: keys.map((key) => ({ ...ITEM[key]! })),
    discount: null,
    paymentMethod: { type: "sepa_debit", brand: null, last4: "1234" },
    ...overrides,
  };
}

function event(type: string, ids: Partial<BillingEvent>): BillingEvent {
  const id = `evt_web_${uniqueSuffix()}`;
  eventIds.push(id);
  return { id, type, customerId: null, subscriptionId: null, invoiceId: null, checkoutSessionId: null, chargeId: null, ...ids };
}

/** Local con pago ya hecho por Checkout y la suscripción de Stripe con esos items. */
async function paidTenant(modules: ModuleKeyValue[], keys: string[], overrides: Partial<SubscriptionSnapshot> = {}) {
  const suffix = uniqueSuffix();
  const input = createTenantSchema.parse({
    name: `Bar ${suffix}`,
    slug: `bar-web-${suffix}`,
    ownerEmail: `duena-${suffix}@cubierto.test`,
    modules,
    reason: "",
    billing: "stripe",
  });
  const created = await createTenant(input, actorId);
  if (!created.ok) throw new Error("No se creó");
  const tenantId = created.tenantId;
  tenantIds.push(tenantId);
  const checkout = await startCheckout({ tenantId, request: { modules, pilot: false }, actorUserId: actorId }, deps());
  if (!checkout.ok) throw new Error(checkout.code);
  const session = [...gateway.sessions.values()].find((s) => s.url === checkout.url)!;
  const ids = gateway.completeSession(session.id, subscription(keys, overrides));
  await handleBillingEvent(event("checkout.session.completed", { checkoutSessionId: session.id, customerId: ids.customerId }), deps());
  return { tenantId, ...ids };
}

async function moduleStatus(tenantId: string) {
  const rows = await getTenantDb(tenantId).tenantModule.findMany({ orderBy: { module: "asc" }, select: { module: true, status: true } });
  return Object.fromEntries(rows.map((row) => [row.module, row.status]));
}

function stripeKeys(subscriptionId: string) {
  return gateway.subscriptions
    .get(subscriptionId)!
    .items.map((item) => item.lookupKey)
    .sort();
}

beforeAll(async () => {
  requireTestDatabase();
  process.env.BETTER_AUTH_URL ??= "http://app.localhost:3000";
  const actor = await getSystemDb().user.create({ data: { email: `admin-web-${uniqueSuffix()}@cubierto.test`, isSuperadmin: true } });
  actorId = actor.id;
});

beforeEach(() => {
  gateway = new FakeBillingGateway();
  clock = new Date("2027-03-01T10:00:00Z");
});

afterAll(async () => {
  const db = getSystemDb();
  const where = { tenantId: { in: tenantIds } };
  await db.processedWebhook.deleteMany({ where: { id: { in: eventIds } } });
  await db.pendingModuleChange.deleteMany({ where });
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

/** Genera el enlace y devuelve la sesión de Stripe. */
async function siteLink(tenantId: string, sendEmail = false) {
  const result = await startSiteSetup({ tenantId, actorUserId: actorId, sendEmail }, deps());
  if (!result.ok) throw new Error(result.code);
  return { ...result, session: [...gateway.sessions.values()].find((s) => s.url === result.url)! };
}

function sessionEvent(type: string, session: { id: string; customerId: string | null }) {
  return handleBillingEvent(event(`checkout.session.${type}`, { checkoutSessionId: session.id, customerId: session.customerId }), deps());
}

async function outboxTypes(tenantId: string, ids: string[]) {
  const rows = await getTenantDb(tenantId).outboxEvent.findMany({ where: { id: { in: ids } }, select: { type: true, payload: true } });
  return rows.map((row) => (row.payload as { kind?: string }).kind ?? row.type).sort();
}

async function checkoutStatus(id: string) {
  return (await getSystemDb().billingCheckout.findUniqueOrThrow({ where: { id } })).status;
}

describe("BILL-04 · añadir la web a un local que ya paga", () => {
  test("BILL-04: con carta y reservas, el enlace no cambia nada; al pagarlo pasa al pack y la web se activa", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    expect(await getSiteSetupView(tenantId, clock)).toMatchObject({ state: "AVAILABLE", currentCents: 6800, monthlyCents: 7900, becomesPack: true, link: null });

    const { session, checkoutId, url } = await siteLink(tenantId);
    expect(gateway.itemUpdates).toEqual([]);
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    expect(await getSiteSetupView(tenantId, clock)).toMatchObject({ link: { url } });
    expect((await getModuleOptions(tenantId, clock))?.sitePayment).toMatchObject({ url, monthlyCents: 7900 });

    gateway.completePayment(session.id);
    const outcome = await sessionEvent("completed", session);
    expect(stripeKeys(subscriptionId)).toEqual(["pack_monthly"]);
    expect(gateway.itemUpdates).toEqual([expect.objectContaining({ targetKeys: ["pack_monthly"], prorate: true })]);
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    expect(await checkoutStatus(checkoutId)).toBe("COMPLETED");
    expect(await outboxTypes(tenantId, outcome.outboxEventIds)).toEqual(["SITE_PAID", "billing.site_added"]);
    expect(await getSiteSetupView(tenantId, clock)).toBeNull();
    expect((await getModuleOptions(tenantId, clock))?.sitePayment).toBeNull();
  });

  test("BILL-04: solo con carta, la web entra como cuota suelta (24 € + 39 €)", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const { session } = await siteLink(tenantId);
    gateway.completePayment(session.id);
    await sessionEvent("completed", session);
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "site_monthly"]);
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE" });
  });

  test("BILL-04: con domiciliación, la web espera a que el banco confirme y no se puede generar otro enlace", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const { session, checkoutId } = await siteLink(tenantId);
    gateway.completePayment(session.id, "unpaid");
    // Antes de que llegue el webhook, Stripe ya dice que está pagada.
    expect(await startSiteSetup({ tenantId, actorUserId: actorId, sendEmail: false }, deps())).toEqual({ ok: false, code: "SITE_PAYMENT_PROCESSING" });

    const outcome = await sessionEvent("completed", session);
    expect(outcome.outboxEventIds).toEqual([]);
    expect(await checkoutStatus(checkoutId)).toBe("PROCESSING");
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly"]);
    expect(await getSiteSetupView(tenantId, clock)).toEqual({ state: "PROCESSING" });
    expect(await getModuleOptions(tenantId, clock)).toMatchObject({ siteProcessing: true, sitePayment: null });
    expect(await startSiteSetup({ tenantId, actorUserId: actorId, sendEmail: false }, deps())).toEqual({ ok: false, code: "SITE_PAYMENT_PROCESSING" });

    session.paymentStatus = "paid";
    await sessionEvent("async_payment_succeeded", session);
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "site_monthly"]);
    expect(await checkoutStatus(checkoutId)).toBe("COMPLETED");
  });

  test("BILL-04: si el banco rechaza el adeudo, el plan sigue igual, se avisa al superadmin y se puede repetir", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const { session, checkoutId } = await siteLink(tenantId);
    gateway.completePayment(session.id, "unpaid");
    await sessionEvent("completed", session);
    const outcome = await sessionEvent("async_payment_failed", session);
    expect(await outboxTypes(tenantId, outcome.outboxEventIds)).toEqual(["SITE_PAYMENT_FAILED"]);
    expect(await checkoutStatus(checkoutId)).toBe("EXPIRED");
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly"]);
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE" });
    expect((await siteLink(tenantId)).ok).toBe(true);
  });

  test("BILL-08: si Stripe falla al sumar la web, el reintento la añade una sola vez y un evento más no repite nada", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const { session, checkoutId } = await siteLink(tenantId);
    gateway.completePayment(session.id);
    const completed = event("checkout.session.completed", { checkoutSessionId: session.id, customerId: session.customerId });
    gateway.failNextUpdate = true;
    await expect(handleBillingEvent(completed, deps())).rejects.toThrow();
    expect(await checkoutStatus(checkoutId)).toBe("OPEN");

    expect((await handleBillingEvent(completed, deps())).status).toBe("processed");
    expect((await handleBillingEvent(completed, deps())).status).toBe("duplicate");
    expect((await sessionEvent("async_payment_succeeded", session)).outboxEventIds).toEqual([]);
    expect(gateway.itemUpdates).toHaveLength(1);
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "site_monthly"]);
  });

  test("BILL-04: otro enlace anula el anterior; el del alta de la web no cuenta como alta pendiente del local", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const first = await siteLink(tenantId);
    const second = await siteLink(tenantId);
    expect(gateway.expired).toEqual([first.session.id]);
    expect(await checkoutStatus(first.checkoutId)).toBe("EXPIRED");

    // Cancela el plan con el enlace vivo: el panel no pide "completa el pago" y, si lo paga, se avisa.
    gateway.subscriptions.get(subscriptionId)!.status = "canceled";
    await handleBillingEvent(event("customer.subscription.deleted", { subscriptionId, customerId }), deps());
    expect(await getBillingBanner(tenantId, clock)).toBeNull();
    gateway.completePayment(second.session.id);
    const outcome = await sessionEvent("completed", second.session);
    expect(await outboxTypes(tenantId, outcome.outboxEventIds)).toEqual(["SITE_PAID_NOT_ADDED"]);
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "CANCELED" });
  });

  test("BILL-04: sin plan, con impago, con baja pedida o con la web ya contratada no hay enlace", async () => {
    const start = (tenantId: string) => startSiteSetup({ tenantId, actorUserId: actorId, sendEmail: false }, deps());
    const pack = await paidTenant(["SITE", "MENU", "RESERVATIONS"], ["pack_monthly"]);
    expect(await start(pack.tenantId)).toEqual({ ok: false, code: "ALREADY_ACTIVE" });
    expect(await getSiteSetupView(pack.tenantId, clock)).toBeNull();
    await scheduleRemoval({ tenantId: pack.tenantId, module: "SITE", actorUserId: null }, deps());
    expect(await start(pack.tenantId)).toEqual({ ok: false, code: "SITE_LEAVING" });

    const late = await paidTenant(["MENU"], ["menu_monthly"], { status: "past_due" });
    expect(await start(late.tenantId)).toEqual({ ok: false, code: "PAYMENT_PENDING" });
    const leaving = await paidTenant(["MENU"], ["menu_monthly"]);
    await cancelPlan({ tenantId: leaving.tenantId, actorUserId: null }, deps());
    expect(await start(leaving.tenantId)).toEqual({ ok: false, code: "PLAN_ENDING" });
    expect(await getSiteSetupView(leaving.tenantId, clock)).toEqual({ state: "BLOCKED", code: "PLAN_ENDING" });

    const canceled = await paidTenant(["MENU"], ["menu_monthly"], { status: "canceled" });
    expect(await start(canceled.tenantId)).toEqual({ ok: false, code: "NO_SUBSCRIPTION" });
  });

  test("BILL-04: una web en cortesía que se paga deja de ser cortesía", async () => {
    const { tenantId } = await paidTenant(["MENU"], ["menu_monthly"]);
    await setModuleOverride({ tenantId, module: "SITE", action: "ACTIVATE", reason: "Cortesía", actorUserId: actorId });
    const { session } = await siteLink(tenantId);
    gateway.completePayment(session.id);
    await sessionEvent("completed", session);
    expect(await getTenantDb(tenantId).tenantModule.findFirst({ where: { module: "SITE" } })).toMatchObject({ status: "ACTIVE", overrideReason: null });
  });

  test("BILL-04: el email lleva el enlace vigente al responsable y no sale si ya se ha sustituido", async () => {
    clock = new Date();
    const { tenantId } = await paidTenant(["MENU"], ["menu_monthly"], { currentPeriodEnd: new Date(Date.now() + 20 * DAY) });
    const old = await siteLink(tenantId, true);
    const link = await siteLink(tenantId, true);
    const sent: EmailMessage[] = [];
    const outbox = { ...defaultOutboxDeps(), email: { send: async (m: EmailMessage) => void sent.push(m) } };
    expect((await dispatchOutboxEvent(old.emailEventId!, outbox)).status).toBe("FAILED");
    expect((await dispatchOutboxEvent(link.emailEventId!, outbox)).status).toBe("SENT");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain(link.url);
    expect(sent[0]!.text).toMatch(/299,00\s€/);
  });

  test("aislamiento: el enlace del tenant A no aparece en el tenant B", async () => {
    const a = await paidTenant(["MENU"], ["menu_monthly"]);
    const b = await paidTenant(["MENU"], ["menu_monthly"]);
    await siteLink(a.tenantId);
    expect(await getSiteSetupView(b.tenantId, clock)).toMatchObject({ state: "AVAILABLE", link: null });
    expect((await getModuleOptions(b.tenantId, clock))?.sitePayment).toBeNull();
  });
});

describe("BILL-11 · descuento en el alta", () => {
  test("BILL-11: el enlace rebajado de la web cobra 199 € y el descuento queda en la ficha al pagarse", async () => {
    const { tenantId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const result = await startSiteSetup({ tenantId, actorUserId: actorId, sendEmail: false, setupCents: 19900 }, deps());
    if (!result.ok) throw new Error(result.code);
    const session = [...gateway.sessions.values()].find((s) => s.url === result.url)!;
    expect(session.input).toMatchObject({ setupUnitCents: 16446 });
    expect(await getSiteSetupView(tenantId, clock)).toMatchObject({ link: { setupCents: 19900 } });
    expect((await getTenantBillingAdmin(tenantId, clock))?.setupDiscount).toBeNull();
    gateway.completePayment(session.id);
    await sessionEvent("completed", session);
    expect((await getTenantBillingAdmin(tenantId, clock))?.setupDiscount).toEqual({ totalCents: 19900, fullCents: 29900, at: clock });
    const audit = await getTenantDb(tenantId).auditLog.findFirstOrThrow({ where: { action: "billing.site_setup_created" } });
    expect(audit).toMatchObject({ actorUserId: actorId, data: { setupCents: 19900, setupFullCents: 29900 } });
  });

  test("BILL-11: sin cobrar el alta, la web entra ya, anula el enlace que hubiera y no se repite", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    const link = await siteLink(tenantId);
    const result = await addSiteForFree({ tenantId, actorUserId: actorId }, deps());
    if (!result.ok) throw new Error(result.code);
    expect(gateway.expired).toEqual([link.session.id]);
    expect(stripeKeys(subscriptionId)).toEqual(["pack_monthly"]);
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    expect((await getTenantBillingAdmin(tenantId, clock))?.setupDiscount).toMatchObject({ totalCents: 0, fullCents: 29900 });
    const sent: EmailMessage[] = [];
    await dispatchOutboxEvent(result.emailEventId, { ...defaultOutboxDeps(), email: { send: async (m) => void sent.push(m) } });
    expect(sent[0]!.text).toContain("sin coste de alta");
    expect(sent[0]!.text).not.toContain("pago");
    expect(await addSiteForFree({ tenantId, actorUserId: actorId }, deps())).toEqual({ ok: false, code: "ALREADY_ACTIVE" });
  });

  test("BILL-11: no se añade gratis si el enlace anterior ya está pagado", async () => {
    const { tenantId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const { session } = await siteLink(tenantId);
    gateway.completePayment(session.id);
    expect(await addSiteForFree({ tenantId, actorUserId: actorId }, deps())).toEqual({ ok: false, code: "SITE_PAYMENT_PROCESSING" });
  });

  test("BILL-11: en un alta nueva, el enlace regenerado conserva el descuento", async () => {
    const { tenantId } = await paidTenant(["MENU"], ["menu_monthly"], { status: "canceled" });
    const request = { modules: ["SITE", "MENU", "RESERVATIONS"] as ModuleKeyValue[], pilot: false, setupCents: 19900 };
    expect((await startCheckout({ tenantId, request, actorUserId: actorId }, deps())).ok).toBe(true);
    clock = new Date(clock.getTime() + 2 * DAY);
    expect((await payPendingCheckout(tenantId, null, deps())).ok).toBe(true);
    expect((await findPendingCheckout(tenantId, clock))?.request).toMatchObject({ setupCents: 19900, setupFullCents: 29900 });
    expect([...gateway.sessions.values()].at(-1)!.input).toMatchObject({ plan: { setupUnitCents: 16446, trialDays: 30 } });
  });
});
