import { getSystemDb, getTenantDb, type TenantTransaction } from "@cubierto/db";
import { MODULE_KEYS, type ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { reportException } from "@/observability/report";
import {
  currentModules,
  keysAfterRemovals,
  monthlyCentsFor,
  monthlyKeysFor,
  nextPeriodModules,
  planAddModule,
  planAddSite,
  planRemoveModule,
  removalIsDue,
  type AddPlan,
  type PlanState,
  type RemovePlan,
} from "../domain/changes";
import { catalogLines, invoiceTotals } from "../domain/amounts";
import type { SubscriptionItemSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import { billedModules, isLiveSubscriptionStatus, moduleStatusFor } from "../domain/state";
import { findSiteSetupLink, hasSiteSetupProcessing, startCheckout } from "./checkout";
import type { BillingDeps } from "./deps";
import { applySubscriptionSnapshot, modulesInUse, pendingRemovals, syncModules } from "./sync";

/**
 * BILL-04, BILL-05 y BILL-06 · Añadir y quitar módulos desde el panel, pack automático y bajas.
 *
 * Cada cambio lee primero la suscripción actual de Stripe (no la copia local), la cambia fuera de
 * toda transacción y con clave de idempotencia (CLAUDE.md §11, 05-pagos §9), y aplica el estado
 * que devuelve Stripe en una transacción del local junto con el registro en `AuditLog`. El webhook
 * `customer.subscription.updated` que llega después aplica el mismo estado: es idempotente.
 */

export type ChangeError =
  | "NO_SUBSCRIPTION"
  | "ALREADY_ACTIVE"
  | "SITE_BY_REQUEST"
  | "PAYMENT_PENDING"
  | "PLAN_ENDING"
  | "COURTESY"
  | "NOT_ACTIVE"
  | "ALREADY_SCHEDULED"
  | "NOT_SCHEDULED"
  | "NOT_ENDING"
  | "STRIPE_ERROR";

export type ChangeResult =
  | {
      ok: true;
      kind: "ADDED" | "REMOVAL_UNDONE" | "REMOVAL_SCHEDULED" | "PLAN_CANCELED" | "PLAN_RESUMED";
      effectiveAt?: Date;
    }
  | { ok: true; kind: "CHECKOUT"; url: string }
  | { ok: false; code: ChangeError };

export interface LiveSubscription {
  stripeSubscriptionId: string;
  stripeStatus: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date;
  items: SubscriptionItemSnapshot[];
}

export async function readLive(tenantId: string): Promise<LiveSubscription | null> {
  const row = await getTenantDb(tenantId).subscription.findFirst({
    select: {
      stripeSubscriptionId: true,
      stripeStatus: true,
      cancelAtPeriodEnd: true,
      currentPeriodEnd: true,
      items: true,
    },
  });
  if (!row || !isLiveSubscriptionStatus(row.stripeStatus)) return null;
  return {
    ...row,
    items: (Array.isArray(row.items) ? row.items : []) as unknown as SubscriptionItemSnapshot[],
  };
}

async function courtesyModules(tenantId: string): Promise<ModuleKeyValue[]> {
  const rows = await getTenantDb(tenantId).tenantModule.findMany({
    where: { overrideReason: { not: null }, status: "ACTIVE" },
    select: { module: true },
  });
  return rows.map((row) => row.module);
}

/** Estado para decidir un cambio: de la suscripción leída de Stripe o, para pintar el panel, de la copia local. */
export async function planState(
  tenantId: string,
  subscription: {
    status: string;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: Date;
    items: readonly SubscriptionItemSnapshot[];
  },
): Promise<PlanState> {
  const [pending, courtesy] = await Promise.all([getTenantDb(tenantId).$tenantTransaction((tx) => pendingRemovals(tx)), courtesyModules(tenantId)]);
  return {
    status: subscription.status,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    currentPeriodEnd: subscription.currentPeriodEnd,
    stripeModules: billedModules(subscription.items),
    pending,
    courtesy,
  };
}

export function localSnapshot(live: LiveSubscription) {
  return {
    status: live.stripeStatus,
    cancelAtPeriodEnd: live.cancelAtPeriodEnd,
    currentPeriodEnd: live.currentPeriodEnd,
    items: live.items,
  };
}

async function audit(tx: TenantTransaction, tenantId: string, actorUserId: string | null, action: string, data: object): Promise<void> {
  await tx.auditLog.create({ data: { tenantId, actorUserId, action, data } });
}

function stripeFailure(tenantId: string, error: unknown, what: string): ChangeResult {
  reportException(error, { tenantId, tags: { billing: what } });
  return { ok: false, code: "STRIPE_ERROR" };
}

/** Lo que se enseña antes de confirmar "Añadir" (BILL-04: confirmar el importe). */
export async function previewAddModule(
  tenantId: string,
  module: ModuleKeyValue,
  now: Date,
): Promise<AddPlan | { ok: false; code: "NO_SUBSCRIPTION" }> {
  const live = await readLive(tenantId);
  if (!live) return { ok: false, code: "NO_SUBSCRIPTION" };
  return planAddModule(await planState(tenantId, localSnapshot(live)), module, now);
}

/** Lo que se enseña antes de confirmar "Quitar" (BILL-05: "Pasarás a pagar … desde el …"). */
export async function previewRemoveModule(
  tenantId: string,
  module: ModuleKeyValue,
  now: Date,
): Promise<RemovePlan | { ok: false; code: "NO_SUBSCRIPTION" }> {
  const live = await readLive(tenantId);
  if (!live) return { ok: false, code: "NO_SUBSCRIPTION" };
  return planRemoveModule(await planState(tenantId, localSnapshot(live)), module, now);
}

/**
 * BILL-04 · Añadir un módulo. Con suscripción viva se añade el item prorrateado (o el pack, si con él
 * tiene los tres: BILL-05); si tenía una baja programada de ese módulo, se deshace. Sin suscripción,
 * va a Checkout como en el alta (BILL-03).
 */
export async function addModule(
  input: {
    tenantId: string;
    module: ModuleKeyValue;
    actorUserId: string | null;
  },
  deps: BillingDeps,
): Promise<ChangeResult> {
  const { tenantId, module, actorUserId } = input;
  const live = await readLive(tenantId);
  if (!live) {
    if (module === "SITE") return { ok: false, code: "SITE_BY_REQUEST" };
    const checkout = await startCheckout({ tenantId, request: { modules: [module], pilot: false }, actorUserId }, deps);
    if (!checkout.ok)
      return {
        ok: false,
        code: checkout.code === "STRIPE_ERROR" ? "STRIPE_ERROR" : "NO_SUBSCRIPTION",
      };
    return { ok: true, kind: "CHECKOUT", url: checkout.url };
  }

  let fresh: SubscriptionSnapshot;
  try {
    fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
  } catch (error) {
    return stripeFailure(tenantId, error, "add-module");
  }
  const now = deps.now();
  const plan = planAddModule(await planState(tenantId, fresh), module, now);
  if (!plan.ok) return plan;

  if (plan.kind === "UNDO_REMOVAL") return undoRemoval({ tenantId, module, actorUserId }, deps);

  let updated: SubscriptionSnapshot;
  try {
    updated = await deps.gateway.updateSubscriptionItems(
      {
        subscriptionId: fresh.id,
        current: fresh.items,
        targetKeys: plan.stripeKeys,
        prorate: true,
      },
      // Mismo estado de partida + mismo módulo = misma petición: un doble clic no cobra dos veces.
      `add-module:${fresh.id}:${module}:${fresh.items.map((item) => item.stripeItemId).join(",")}`,
    );
  } catch (error) {
    return stripeFailure(tenantId, error, "add-module");
  }

  await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    await applySubscriptionSnapshot(tx, tenantId, updated, now);
    await audit(tx, tenantId, actorUserId, "billing.module_added", {
      module,
      items: plan.stripeKeys,
      becomesPack: plan.becomesPack,
    });
  });
  return { ok: true, kind: "ADDED" };
}

/**
 * BILL-06 · Quitar un módulo al final del periodo pagado. Queda un `PendingModuleChange`; el cron
 * diario lo quita en Stripe sin prorrateo (BILL-05: el pack pasa a los dos que quedan). Si es el
 * último módulo, es la baja de todo.
 */
export async function scheduleRemoval(
  input: {
    tenantId: string;
    module: ModuleKeyValue;
    actorUserId: string | null;
  },
  deps: BillingDeps,
): Promise<ChangeResult> {
  const { tenantId, module, actorUserId } = input;
  const live = await readLive(tenantId);
  if (!live) return { ok: false, code: "NO_SUBSCRIPTION" };

  let fresh: SubscriptionSnapshot;
  try {
    fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
  } catch (error) {
    return stripeFailure(tenantId, error, "remove-module");
  }
  const now = deps.now();
  const plan = planRemoveModule(await planState(tenantId, fresh), module, now);
  if (!plan.ok) return plan;
  if (plan.kind === "CANCEL_ALL") return cancelPlan({ tenantId, actorUserId }, deps);

  await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    await tx.pendingModuleChange.create({
      data: {
        tenantId,
        module,
        action: "remove",
        effectiveAt: plan.effectiveAt,
        createdByUserId: actorUserId,
      },
    });
    await audit(tx, tenantId, actorUserId, "billing.module_removal_scheduled", {
      module,
      effectiveAt: plan.effectiveAt.toISOString(),
      remaining: plan.remaining,
    });
  });

  // Si el periodo acaba en menos de 48 h, se quita ya en Stripe para que no entre en la renovación.
  if (removalIsDue(plan.effectiveAt, now)) await applyTenantRemovals(tenantId, deps);
  return { ok: true, kind: "REMOVAL_SCHEDULED", effectiveAt: plan.effectiveAt };
}

/** BILL-06 · Deshacer la baja de un módulo. Si ya se había quitado en Stripe, se vuelve a poner sin cobrar el periodo pagado. */
export async function undoRemoval(
  input: {
    tenantId: string;
    module: ModuleKeyValue;
    actorUserId: string | null;
  },
  deps: BillingDeps,
): Promise<ChangeResult> {
  const { tenantId, module, actorUserId } = input;
  const db = getTenantDb(tenantId);
  const pending = await db.pendingModuleChange.findFirst({
    where: { module, action: "remove", canceledAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, appliedAt: true, effectiveAt: true },
  });
  const now = deps.now();
  if (!pending || pending.effectiveAt.getTime() <= now.getTime()) return { ok: false, code: "NOT_SCHEDULED" };

  let updated: SubscriptionSnapshot | null = null;
  if (pending.appliedAt) {
    const live = await readLive(tenantId);
    if (!live) return { ok: false, code: "NO_SUBSCRIPTION" };
    try {
      const fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
      const target = monthlyKeysFor([...billedModules(fresh.items), module]);
      // Sin prorrateo: el periodo en curso ya estaba pagado con este módulo dentro.
      updated = await deps.gateway.updateSubscriptionItems(
        {
          subscriptionId: fresh.id,
          current: fresh.items,
          targetKeys: target,
          prorate: false,
        },
        `undo-removal:${pending.id}`,
      );
    } catch (error) {
      return stripeFailure(tenantId, error, "undo-removal");
    }
  }

  await db.$tenantTransaction(async (tx) => {
    await tx.pendingModuleChange.update({
      where: { id: pending.id },
      data: { canceledAt: now },
    });
    if (updated) await applySubscriptionSnapshot(tx, tenantId, updated, now);
    await audit(tx, tenantId, actorUserId, "billing.module_removal_undone", {
      module,
      wasApplied: Boolean(pending.appliedAt),
    });
  });
  return { ok: true, kind: "REMOVAL_UNDONE" };
}

/** BILL-06 · Baja de todo al final del periodo (`cancel_at_period_end`). Hasta la fecha, todo funciona. */
export async function cancelPlan(input: { tenantId: string; actorUserId: string | null }, deps: BillingDeps): Promise<ChangeResult> {
  return setPlanEnding(input, true, deps);
}

/** BILL-06 · Deshacer la baja de todo. */
export async function resumePlan(input: { tenantId: string; actorUserId: string | null }, deps: BillingDeps): Promise<ChangeResult> {
  return setPlanEnding(input, false, deps);
}

async function setPlanEnding(input: { tenantId: string; actorUserId: string | null }, cancel: boolean, deps: BillingDeps): Promise<ChangeResult> {
  const { tenantId, actorUserId } = input;
  const live = await readLive(tenantId);
  if (!live) return { ok: false, code: "NO_SUBSCRIPTION" };
  if (live.cancelAtPeriodEnd === cancel) return { ok: false, code: cancel ? "PLAN_ENDING" : "NOT_ENDING" };

  let updated: SubscriptionSnapshot;
  try {
    updated = await deps.gateway.setCancelAtPeriodEnd(
      live.stripeSubscriptionId,
      cancel,
      `${cancel ? "cancel" : "resume"}:${live.stripeSubscriptionId}:${deps.now().toISOString().slice(0, 16)}`,
    );
  } catch (error) {
    return stripeFailure(tenantId, error, cancel ? "cancel-plan" : "resume-plan");
  }
  const now = deps.now();
  await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    await applySubscriptionSnapshot(tx, tenantId, updated, now);
    await audit(tx, tenantId, actorUserId, cancel ? "billing.plan_cancel_scheduled" : "billing.plan_resumed", {
      effectiveAt: updated.currentPeriodEnd.toISOString(),
    });
  });
  return {
    ok: true,
    kind: cancel ? "PLAN_CANCELED" : "PLAN_RESUMED",
    effectiveAt: updated.currentPeriodEnd,
  };
}

/**
 * Quita en Stripe, sin prorrateo, las bajas del local que ya tocan (48 h antes del fin del periodo
 * o después). Una sola llamada para todas: el pack pasa directamente a lo que queda.
 */
async function applyTenantRemovals(tenantId: string, deps: BillingDeps): Promise<"applied" | "nothing"> {
  const db = getTenantDb(tenantId);
  const now = deps.now();
  const due = (
    await db.pendingModuleChange.findMany({
      where: { action: "remove", canceledAt: null, appliedAt: null },
      select: { id: true, module: true, effectiveAt: true },
    })
  ).filter((change) => removalIsDue(change.effectiveAt, now));
  if (due.length === 0) return "nothing";

  const live = await readLive(tenantId);
  if (!live) {
    // Sin suscripción viva no hay nada que quitar en Stripe: se cierran para no repetirlas.
    await db.pendingModuleChange.updateMany({
      where: { id: { in: due.map((change) => change.id) } },
      data: { appliedAt: now },
    });
    return "applied";
  }

  const fresh = await deps.gateway.getSubscription(live.stripeSubscriptionId);
  const target = keysAfterRemovals(
    billedModules(fresh.items),
    due.map((change) => change.module),
  );
  const updated = await deps.gateway.updateSubscriptionItems(
    {
      subscriptionId: fresh.id,
      current: fresh.items,
      targetKeys: target,
      prorate: false,
    },
    `apply-removals:${due
      .map((change) => change.id)
      .sort()
      .join(",")}`,
  );
  await db.$tenantTransaction(async (tx) => {
    await tx.pendingModuleChange.updateMany({
      where: { id: { in: due.map((change) => change.id) } },
      data: { appliedAt: now },
    });
    await applySubscriptionSnapshot(tx, tenantId, updated, now);
    await audit(tx, tenantId, null, "billing.module_removal_applied", {
      modules: due.map((change) => change.module),
      items: target,
    });
  });
  return "applied";
}

/**
 * BILL-06 · Tarea diaria (`/api/cron/daily`):
 * 1. Quita en Stripe las bajas que tocan (48 h antes del fin del periodo).
 * 2. Pasa a CANCELED los módulos cuya baja ya ha llegado a su fecha.
 * Un fallo en un local no para a los demás. systemDb solo para encontrar los locales (packages/db/README.md).
 */
export async function runModuleChangeTasks(deps: BillingDeps): Promise<{ applied: number; closed: number; failed: number }> {
  const now = deps.now();
  const horizon = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const system = getSystemDb();
  const [toApply, toClose] = await Promise.all([
    system.pendingModuleChange.findMany({
      where: {
        action: "remove",
        canceledAt: null,
        appliedAt: null,
        effectiveAt: { lte: horizon },
      },
      select: { tenantId: true },
      distinct: ["tenantId"],
    }),
    system.pendingModuleChange.findMany({
      where: {
        action: "remove",
        canceledAt: null,
        appliedAt: { not: null },
        effectiveAt: { lte: now, gt: weekAgo },
      },
      select: { tenantId: true },
      distinct: ["tenantId"],
    }),
  ]);

  let applied = 0;
  let closed = 0;
  let failed = 0;
  for (const { tenantId } of toApply) {
    try {
      if ((await applyTenantRemovals(tenantId, deps)) === "applied") applied += 1;
    } catch (error) {
      failed += 1;
      reportException(error, { tenantId, tags: { billing: "apply-removals" } });
    }
  }
  for (const { tenantId } of toClose) {
    try {
      const changed = await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
        const subscription = await tx.subscription.findFirst();
        if (!subscription) return 0;
        const items = subscription.items as unknown as SubscriptionItemSnapshot[];
        const target = moduleStatusFor(subscription.stripeStatus, subscription.pastDueSince, now);
        return (await syncModules(tx, tenantId, await modulesInUse(tx, items, now), target)).length;
      });
      if (changed > 0) closed += 1;
    } catch (error) {
      failed += 1;
      reportException(error, { tenantId, tags: { billing: "close-removals" } });
    }
  }
  return { applied, closed, failed };
}

export type ModuleOptionState = "INCLUDED" | "LEAVING" | "AVAILABLE" | "COURTESY" | "BY_REQUEST";

export interface ModuleOption {
  module: ModuleKeyValue;
  state: ModuleOptionState;
  /** LEAVING: hasta cuándo funciona. */
  leavingAt: Date | null;
}

export interface ModuleOptions {
  options: ModuleOption[];
  /** Se pueden añadir o quitar módulos (al día y sin baja de todo). */
  canChange: boolean;
  /** Cuota sin IVA a precio de catálogo desde el próximo periodo, con las bajas programadas. */
  nextMonthlyCents: number;
  /** La misma cuota con IVA: es el próximo cobro si hay bajas programadas. */
  nextMonthlyWithVatCents: number;
  nextPeriodStartsAt: Date;
  /** Enlace de pago vigente del alta de la web, si el superadmin lo ha generado, y la cuota que quedaría. */
  sitePayment: { url: string; expiresAt: Date; setupCents: number; monthlyCents: number } | null;
  /** El alta de la web está pagada por domiciliación y falta que la confirme el banco. */
  siteProcessing: boolean;
}

/** BILL-04 a BILL-06 · Qué enseña "Tus módulos" en Ajustes → Plan y factura, sin llamar a Stripe. */
export async function getModuleOptions(tenantId: string, now: Date): Promise<ModuleOptions | null> {
  const live = await readLive(tenantId);
  if (!live) return null;
  const state = await planState(tenantId, localSnapshot(live));
  const current = currentModules(state, now);
  const sitePlan = planAddSite(state, now);
  const siteProcessing = await hasSiteSetupProcessing(tenantId);
  const siteLink = sitePlan.ok && !siteProcessing ? await findSiteSetupLink(tenantId, now) : null;
  const options = MODULE_KEYS.map((module): ModuleOption => {
    const leaving = state.pending.find((removal) => removal.module === module);
    if (leaving) return { module, state: "LEAVING", leavingAt: leaving.effectiveAt };
    if (current.includes(module)) return { module, state: "INCLUDED", leavingAt: null };
    if (state.courtesy.includes(module)) return { module, state: "COURTESY", leavingAt: null };
    return {
      module,
      state: module === "SITE" ? "BY_REQUEST" : "AVAILABLE",
      leavingAt: null,
    };
  });
  return {
    options,
    canChange: ["active", "trialing"].includes(state.status) && !state.cancelAtPeriodEnd,
    nextMonthlyCents: monthlyCentsFor(nextPeriodModules(state, now)),
    nextMonthlyWithVatCents: invoiceTotals(catalogLines(monthlyKeysFor(nextPeriodModules(state, now)))).totalCents,
    nextPeriodStartsAt: state.currentPeriodEnd,
    sitePayment: siteLink && sitePlan.ok ? { ...siteLink, monthlyCents: sitePlan.monthlyCents } : null,
    siteProcessing,
  };
}
