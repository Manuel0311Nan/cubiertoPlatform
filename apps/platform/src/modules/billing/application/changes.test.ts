import { disconnectDb, getSystemDb, getTenantDb } from "@cubierto/db";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createTenant } from "@/modules/tenancy/application/create-tenant";
import { createTenantSchema } from "@/modules/tenancy/domain/create-tenant";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { requireTestDatabase, uniqueSuffix } from "@/test/database";
import type { BillingEvent } from "../domain/events";
import type { SubscriptionItemSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import { addModule, cancelPlan, getModuleOptions, resumePlan, runModuleChangeTasks, scheduleRemoval, undoRemoval } from "./changes";
import { startCheckout } from "./checkout";
import type { BillingDeps } from "./deps";
import { FakeBillingGateway } from "./fake-gateway";
import { getBillingOverview } from "./overview";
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
  const id = `evt_chg_${uniqueSuffix()}`;
  eventIds.push(id);
  return { id, type, customerId: null, subscriptionId: null, invoiceId: null, checkoutSessionId: null, chargeId: null, ...ids };
}

/** Local con pago ya hecho por Checkout y la suscripción de Stripe con esos items. */
async function paidTenant(modules: ModuleKeyValue[], keys: string[], overrides: Partial<SubscriptionSnapshot> = {}) {
  const suffix = uniqueSuffix();
  const input = createTenantSchema.parse({
    name: `Bar ${suffix}`,
    slug: `bar-chg-${suffix}`,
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
  const actor = await getSystemDb().user.create({ data: { email: `admin-chg-${uniqueSuffix()}@cubierto.test`, isSuperadmin: true } });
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

describe("BILL-04 · añadir un módulo desde el panel", () => {
  test("BILL-04: con suscripción viva se añade el item prorrateado y el módulo se activa", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    const result = await addModule({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps());
    expect(result).toEqual({ ok: true, kind: "ADDED" });
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "reservations_monthly"]);
    expect(gateway.itemUpdates.at(-1)).toMatchObject({ prorate: true });
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    expect(await getTenantDb(tenantId).auditLog.count({ where: { action: "billing.module_added" } })).toBe(1);
  });

  test("BILL-05: añadir el tercer módulo deja un único item pack_monthly", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["SITE", "MENU"], ["site_monthly", "menu_monthly"]);
    expect(await addModule({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps())).toMatchObject({ ok: true });
    expect(stripeKeys(subscriptionId)).toEqual(["pack_monthly"]);
    expect(await getTenantDb(tenantId).subscription.findFirst()).toMatchObject({ plan: "PACK" });
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-04: el webhook que llega después no cambia nada (mismo estado)", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant(["MENU"], ["menu_monthly"]);
    await addModule({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps());
    await handleBillingEvent(event("customer.subscription.updated", { subscriptionId, customerId }), deps());
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-04: sin suscripción, añadir lleva al Checkout del alta", async () => {
    const suffix = uniqueSuffix();
    const input = createTenantSchema.parse({
      name: `Bar ${suffix}`,
      slug: `bar-chg-${suffix}`,
      ownerEmail: `duena-${suffix}@cubierto.test`,
      modules: ["MENU"],
      reason: "",
      billing: "stripe",
    });
    const created = await createTenant(input, actorId);
    if (!created.ok) throw new Error("No se creó");
    tenantIds.push(created.tenantId);
    const result = await addModule({ tenantId: created.tenantId, module: "RESERVATIONS", actorUserId: null }, deps());
    expect(result).toMatchObject({ ok: true, kind: "CHECKOUT", url: expect.stringContaining("checkout.stripe.test") });
  });

  test("BILL-04: si Stripe falla, no cambia nada", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    gateway.failNextUpdate = true;
    expect(await addModule({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps())).toEqual({ ok: false, code: "STRIPE_ERROR" });
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly"]);
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE" });
  });
});

describe("BILL-06 · quitar un módulo al final del periodo", () => {
  test("BILL-05, BILL-06: quitar uno del pack lo programa; el cron lo aplica 48 h antes sin prorrateo y el módulo funciona hasta la fecha", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["SITE", "MENU", "RESERVATIONS"], ["pack_monthly"]);
    const result = await scheduleRemoval({ tenantId, module: "SITE", actorUserId: null }, deps());
    expect(result).toEqual({ ok: true, kind: "REMOVAL_SCHEDULED", effectiveAt: PERIOD_END });
    // Hasta que toca, Stripe sigue igual y todo funciona.
    expect(stripeKeys(subscriptionId)).toEqual(["pack_monthly"]);
    expect(await getModuleOptions(tenantId, clock)).toMatchObject({
      nextMonthlyCents: 6800,
      nextMonthlyWithVatCents: 8228,
      options: [{ module: "SITE", state: "LEAVING", leavingAt: PERIOD_END }, { state: "INCLUDED" }, { state: "INCLUDED" }],
    });

    clock = new Date(PERIOD_END.getTime() - 3 * DAY);
    expect(await runModuleChangeTasks(deps())).toEqual({ applied: 0, closed: 0, failed: 0 });

    clock = new Date(PERIOD_END.getTime() - 26 * 3_600_000);
    expect(await runModuleChangeTasks(deps())).toMatchObject({ applied: 1, failed: 0 });
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "reservations_monthly"]);
    expect(gateway.itemUpdates.at(-1)).toMatchObject({ prorate: false });
    expect(await getTenantDb(tenantId).subscription.findFirst()).toMatchObject({ plan: "MODULES" });
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });

    // Pasada la fecha, el cron lo da de baja.
    clock = new Date(PERIOD_END.getTime() + 22 * 3_600_000);
    expect(await runModuleChangeTasks(deps())).toMatchObject({ applied: 0, closed: 1 });
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "CANCELED", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
    expect(await runModuleChangeTasks(deps())).toMatchObject({ applied: 0, closed: 0 });
  });

  test("BILL-06: deshacer la baja antes de aplicarla no toca Stripe", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    await scheduleRemoval({ tenantId, module: "MENU", actorUserId: null }, deps());
    const updates = gateway.itemUpdates.length;
    expect(await undoRemoval({ tenantId, module: "MENU", actorUserId: null }, deps())).toEqual({ ok: true, kind: "REMOVAL_UNDONE" });
    expect(gateway.itemUpdates.length).toBe(updates);
    clock = new Date(PERIOD_END.getTime() - DAY);
    expect(await runModuleChangeTasks(deps())).toMatchObject({ applied: 0 });
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "reservations_monthly"]);
  });

  test("BILL-06: deshacer una baja ya aplicada vuelve a poner el módulo sin prorrateo (y el pack, si son tres)", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["SITE", "MENU", "RESERVATIONS"], ["pack_monthly"]);
    await scheduleRemoval({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps());
    clock = new Date(PERIOD_END.getTime() - DAY);
    await runModuleChangeTasks(deps());
    expect(stripeKeys(subscriptionId)).toEqual(["menu_monthly", "site_monthly"]);

    // "Añadir" un módulo con baja programada es deshacerla.
    expect(await addModule({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps())).toEqual({ ok: true, kind: "REMOVAL_UNDONE" });
    expect(stripeKeys(subscriptionId)).toEqual(["pack_monthly"]);
    expect(gateway.itemUpdates.at(-1)).toMatchObject({ prorate: false });
    clock = new Date(PERIOD_END.getTime() + DAY);
    await runModuleChangeTasks(deps());
    expect(await moduleStatus(tenantId)).toEqual({ SITE: "ACTIVE", MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-06: si el periodo acaba en menos de 48 h, se quita en Stripe al momento", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    clock = new Date(PERIOD_END.getTime() - 5 * 3_600_000);
    await scheduleRemoval({ tenantId, module: "MENU", actorUserId: null }, deps());
    expect(stripeKeys(subscriptionId)).toEqual(["reservations_monthly"]);
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE", RESERVATIONS: "ACTIVE" });
  });

  test("BILL-06: quitar el último módulo es la baja de todo, que se puede deshacer", async () => {
    const { tenantId, subscriptionId } = await paidTenant(["MENU"], ["menu_monthly"]);
    expect(await scheduleRemoval({ tenantId, module: "MENU", actorUserId: null }, deps())).toEqual({
      ok: true,
      kind: "PLAN_CANCELED",
      effectiveAt: PERIOD_END,
    });
    expect(gateway.subscriptions.get(subscriptionId)!.cancelAtPeriodEnd).toBe(true);
    expect((await getBillingOverview(tenantId, clock)).subscription).toMatchObject({ cancelAtPeriodEnd: true });
    expect(await getModuleOptions(tenantId, clock)).toMatchObject({ canChange: false });
    expect(await addModule({ tenantId, module: "RESERVATIONS", actorUserId: null }, deps())).toEqual({ ok: false, code: "PLAN_ENDING" });
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "ACTIVE" });

    expect(await resumePlan({ tenantId, actorUserId: null }, deps())).toMatchObject({ ok: true, kind: "PLAN_RESUMED" });
    expect(gateway.subscriptions.get(subscriptionId)!.cancelAtPeriodEnd).toBe(false);
    expect(await resumePlan({ tenantId, actorUserId: null }, deps())).toEqual({ ok: false, code: "NOT_ENDING" });
    expect(await cancelPlan({ tenantId, actorUserId: null }, deps())).toMatchObject({ ok: true, kind: "PLAN_CANCELED" });
  });

  test("BILL-06: al cancelarse la suscripción en Stripe, todo pasa a CANCELED", async () => {
    const { tenantId, subscriptionId, customerId } = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    await cancelPlan({ tenantId, actorUserId: null }, deps());
    Object.assign(gateway.subscriptions.get(subscriptionId)!, { status: "canceled" });
    clock = new Date(PERIOD_END.getTime() + 60_000);
    await handleBillingEvent(event("customer.subscription.deleted", { subscriptionId, customerId }), deps());
    expect(await moduleStatus(tenantId)).toEqual({ MENU: "CANCELED", RESERVATIONS: "CANCELED" });
  });

  test("Aislamiento: las bajas de un local no se ven ni se aplican en otro", async () => {
    const a = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    const b = await paidTenant(["MENU", "RESERVATIONS"], ["menu_monthly", "reservations_monthly"]);
    await scheduleRemoval({ tenantId: a.tenantId, module: "MENU", actorUserId: null }, deps());
    expect(await getTenantDb(b.tenantId).pendingModuleChange.count()).toBe(0);
    expect(await getModuleOptions(b.tenantId, clock)).toMatchObject({ options: [{ state: "BY_REQUEST" }, { state: "INCLUDED" }, { state: "INCLUDED" }] });
    clock = new Date(PERIOD_END.getTime() - DAY);
    await runModuleChangeTasks(deps());
    expect(stripeKeys(b.subscriptionId)).toEqual(["menu_monthly", "reservations_monthly"]);
    expect(await undoRemoval({ tenantId: b.tenantId, module: "MENU", actorUserId: null }, deps())).toEqual({ ok: false, code: "NOT_SCHEDULED" });
  });
});
