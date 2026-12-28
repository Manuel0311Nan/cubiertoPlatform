import { MODULE_KEYS, type ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import { catalogPrice, MONTHLY_KEY_BY_MODULE, type MonthlyLookupKey } from "./catalog";

/**
 * BILL-04, BILL-05 y BILL-06 · Cambios de módulos con la suscripción viva. Funciones puras: qué
 * items debe tener la suscripción de Stripe y qué se le enseña al OWNER antes de confirmar.
 *
 * Reglas (05-pagos §4 y §7):
 * - Tres módulos = un único item `pack_monthly`; nunca los tres sueltos (BILL-05).
 * - Añadir se prorratea en la próxima factura (BILL-04).
 * - Quitar es siempre al final del periodo pagado, sin devolución (BILL-06). La baja se aplica en
 *   Stripe sin prorrateo hasta 48 h antes del fin del periodo, para que no entre en la renovación,
 *   y el módulo sigue funcionando hasta la fecha.
 * - Quitar el último módulo es darse de baja de todo (`cancel_at_period_end`).
 */

/** Antelación con la que el cron diario quita en Stripe una baja programada (dos pasadas del cron). */
export const REMOVAL_LEAD_MS = 48 * 60 * 60 * 1000;

/** Estados de Stripe con los que se pueden cambiar módulos: al día o en el mes incluido en el alta. */
const CHANGEABLE_STATUSES = new Set(["active", "trialing"]);

/** Items mensuales para un conjunto de módulos: pack si son los tres (BILL-05). */
export function monthlyKeysFor(modules: readonly ModuleKeyValue[]): MonthlyLookupKey[] {
  const set = MODULE_KEYS.filter((key) => modules.includes(key));
  if (set.length === MODULE_KEYS.length) return ["pack_monthly"];
  return set.map((key) => MONTHLY_KEY_BY_MODULE[key]);
}

/** Cuota mensual sin IVA, en céntimos y a precio de catálogo (sin cupón). */
export function monthlyCentsFor(modules: readonly ModuleKeyValue[]): number {
  return monthlyKeysFor(modules).reduce((sum, key) => sum + catalogPrice(key).unitAmountCents, 0);
}

export interface PendingRemoval {
  module: ModuleKeyValue;
  effectiveAt: Date;
  /** Ya quitado en Stripe (el módulo sigue funcionando hasta `effectiveAt`). */
  applied: boolean;
}

export interface PlanState {
  status: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date;
  /** Módulos que cobra hoy la suscripción en Stripe. */
  stripeModules: readonly ModuleKeyValue[];
  /** Bajas programadas sin deshacer. */
  pending: readonly PendingRemoval[];
  /** Módulos activos por decisión del superadmin, sin cobro (PLT-09). */
  courtesy: readonly ModuleKeyValue[];
}

/** Módulos que el local tiene ahora: los que cobra Stripe y los ya quitados que aún no han llegado a su fecha. */
export function currentModules(state: Pick<PlanState, "stripeModules" | "pending">, now: Date): ModuleKeyValue[] {
  const set = new Set<ModuleKeyValue>(state.stripeModules);
  for (const removal of state.pending) {
    if (removal.applied && removal.effectiveAt.getTime() > now.getTime()) set.add(removal.module);
  }
  return MODULE_KEYS.filter((key) => set.has(key));
}

/** Módulos que seguirán en el próximo periodo. */
export function nextPeriodModules(state: Pick<PlanState, "stripeModules" | "pending">, now: Date): ModuleKeyValue[] {
  const leaving = new Set(state.pending.map((removal) => removal.module));
  return currentModules(state, now).filter((key) => !leaving.has(key));
}

export type AddPlan =
  | {
      ok: true;
      kind: "UNDO_REMOVAL";
      modules: ModuleKeyValue[];
      monthlyCents: number;
      reAdd: boolean;
    }
  | {
      ok: true;
      kind: "ADD";
      stripeKeys: MonthlyLookupKey[];
      modules: ModuleKeyValue[];
      monthlyCents: number;
      becomesPack: boolean;
    }
  | {
      ok: false;
      code: "ALREADY_ACTIVE" | "SITE_BY_REQUEST" | "PAYMENT_PENDING" | "PLAN_ENDING" | "COURTESY";
    };

/**
 * BILL-04 · Añadir un módulo a una suscripción viva. Si tenía una baja programada de ese módulo,
 * añadirlo es deshacerla. La web no se contrata sola desde el panel: lleva alta y la hace Manuel a
 * mano en su repositorio (01-webs), así que se pide (decisión de esta ola, a confirmar).
 */
export function planAddModule(state: PlanState, module: ModuleKeyValue, now: Date): AddPlan {
  if (!CHANGEABLE_STATUSES.has(state.status)) return { ok: false, code: "PAYMENT_PENDING" };
  if (state.cancelAtPeriodEnd) return { ok: false, code: "PLAN_ENDING" };

  const pending = state.pending.find((removal) => removal.module === module);
  if (pending) {
    const next = MODULE_KEYS.filter((key) => key === module || nextPeriodModules(state, now).includes(key));
    return {
      ok: true,
      kind: "UNDO_REMOVAL",
      modules: next,
      monthlyCents: monthlyCentsFor(next),
      reAdd: pending.applied,
    };
  }

  if (currentModules(state, now).includes(module)) return { ok: false, code: "ALREADY_ACTIVE" };
  if (state.courtesy.includes(module)) return { ok: false, code: "COURTESY" };
  if (module === "SITE") return { ok: false, code: "SITE_BY_REQUEST" };
  return withModule(state, module, now);
}

/** Cómo queda la suscripción con un módulo más: el item suelto o, si ya son los tres, el pack (BILL-05). */
function withModule(state: PlanState, module: ModuleKeyValue, now: Date): Extract<AddPlan, { kind: "ADD" }> {
  const stripeModules = MODULE_KEYS.filter((key) => key === module || state.stripeModules.includes(key));
  const next = MODULE_KEYS.filter((key) => key === module || nextPeriodModules(state, now).includes(key));
  const stripeKeys = monthlyKeysFor(stripeModules);
  return {
    ok: true,
    kind: "ADD",
    stripeKeys,
    modules: next,
    monthlyCents: monthlyCentsFor(next),
    becomesPack: stripeKeys.includes("pack_monthly") && state.stripeModules.length < MODULE_KEYS.length,
  };
}

export type SiteSetupError = "ALREADY_ACTIVE" | "SITE_LEAVING" | "PAYMENT_PENDING" | "PLAN_ENDING";

/**
 * BILL-04 · Alta de la web para un local que ya paga otros módulos. La pide el superadmin y se paga
 * aparte (`site_setup`); con el pago confirmado, la web entra en la suscripción como cualquier otro
 * módulo. Una web en cortesía sí se puede pasar a pago, igual que en el alta (05-pagos §5).
 */
export function planAddSite(state: PlanState, now: Date): Extract<AddPlan, { kind: "ADD" }> | { ok: false; code: SiteSetupError } {
  if (state.pending.some((removal) => removal.module === "SITE" && removal.effectiveAt.getTime() > now.getTime())) {
    return { ok: false, code: "SITE_LEAVING" };
  }
  if (state.stripeModules.includes("SITE")) return { ok: false, code: "ALREADY_ACTIVE" };
  if (!CHANGEABLE_STATUSES.has(state.status)) return { ok: false, code: "PAYMENT_PENDING" };
  if (state.cancelAtPeriodEnd) return { ok: false, code: "PLAN_ENDING" };
  return withModule(state, "SITE", now);
}

export type RemovePlan =
  | {
      ok: true;
      kind: "REMOVE";
      effectiveAt: Date;
      remaining: ModuleKeyValue[];
      monthlyCents: number;
      leavesPack: boolean;
    }
  | { ok: true; kind: "CANCEL_ALL"; effectiveAt: Date }
  | { ok: false; code: "NOT_ACTIVE" | "ALREADY_SCHEDULED" | "PLAN_ENDING" };

/** BILL-05 y BILL-06 · Quitar un módulo al final del periodo. Si es el último, es la baja de todo. */
export function planRemoveModule(state: PlanState, module: ModuleKeyValue, now: Date): RemovePlan {
  if (state.cancelAtPeriodEnd) return { ok: false, code: "PLAN_ENDING" };
  if (state.pending.some((removal) => removal.module === module)) return { ok: false, code: "ALREADY_SCHEDULED" };
  if (!state.stripeModules.includes(module)) return { ok: false, code: "NOT_ACTIVE" };

  const remaining = nextPeriodModules(state, now).filter((key) => key !== module);
  if (remaining.length === 0)
    return {
      ok: true,
      kind: "CANCEL_ALL",
      effectiveAt: state.currentPeriodEnd,
    };
  return {
    ok: true,
    kind: "REMOVE",
    effectiveAt: state.currentPeriodEnd,
    remaining,
    monthlyCents: monthlyCentsFor(remaining),
    leavesPack: state.stripeModules.length === MODULE_KEYS.length,
  };
}

/** ¿Toca ya quitarla en Stripe? (dentro de las 48 h previas al fin del periodo, o pasada la fecha). */
export function removalIsDue(effectiveAt: Date, now: Date): boolean {
  return effectiveAt.getTime() - now.getTime() <= REMOVAL_LEAD_MS;
}

/** Items que deben quedar en Stripe al aplicar unas bajas. */
export function keysAfterRemovals(stripeModules: readonly ModuleKeyValue[], removing: readonly ModuleKeyValue[]): MonthlyLookupKey[] {
  return monthlyKeysFor(stripeModules.filter((key) => !removing.includes(key)));
}
