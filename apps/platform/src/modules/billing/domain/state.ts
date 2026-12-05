import { MODULE_KEYS, type ModuleKeyValue, type ModuleStatusValue } from "@/modules/tenancy/domain/modules";
import { MODULES_BY_MONTHLY_KEY, isMonthlyLookupKey } from "./catalog";
import type { SubscriptionItemSnapshot } from "./snapshots";

/**
 * Estado de los módulos según la suscripción de Stripe (00-plataforma §6, 05-pagos §5). Funciones
 * puras: el webhook (BILL-08) y el cron diario (BILL-09) las aplican al estado completo leído de Stripe.
 */

/** BILL-09: días de gracia sin pagar antes de suspender. */
export const PAST_DUE_GRACE_DAYS = 14;
/** Plazo en milisegundos: es una duración desde un instante UTC, no depende de la zona del local. */
const GRACE_MS = PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000;

const UNPAID_STATUSES = new Set(["past_due", "incomplete", "unpaid"]);

export function isLiveSubscriptionStatus(status: string): boolean {
  return status !== "canceled" && status !== "incomplete_expired";
}

/** Desde cuándo está sin pagar: se fija al primer impago y se limpia al pagar (BILL-09). */
export function nextPastDueSince(status: string, previous: Date | null, now: Date): Date | null {
  return UNPAID_STATUSES.has(status) ? (previous ?? now) : null;
}

/** ¿Han pasado los 14 días de gracia? (estrictamente más de 14 días). */
export function graceExpired(pastDueSince: Date | null, now: Date): boolean {
  return pastDueSince !== null && now.getTime() - pastDueSince.getTime() > GRACE_MS;
}

/**
 * Tabla de 05-pagos §5: `active` y `trialing` → ACTIVE; `past_due` (y `incomplete`, el adeudo SEPA
 * rechazado) → PAST_DUE, que sigue funcionando, hasta 14 días; `unpaid`, `paused` o más de 14 días →
 * SUSPENDED; `canceled` → CANCELED.
 */
export function moduleStatusFor(status: string, pastDueSince: Date | null, now: Date): ModuleStatusValue {
  switch (status) {
    case "active":
    case "trialing":
      return "ACTIVE";
    case "past_due":
    case "incomplete":
      return graceExpired(pastDueSince, now) ? "SUSPENDED" : "PAST_DUE";
    case "unpaid":
    case "paused":
      return "SUSPENDED";
    case "canceled":
    case "incomplete_expired":
      return "CANCELED";
    default:
      // Un estado nuevo de Stripe que no conocemos: periodo de gracia y que alguien lo mire.
      return "PAST_DUE";
  }
}

/** Módulos que paga la suscripción, en el orden de MODULE_KEYS. */
export function billedModules(items: readonly Pick<SubscriptionItemSnapshot, "lookupKey">[]): ModuleKeyValue[] {
  const billed = new Set<ModuleKeyValue>();
  for (const item of items) {
    if (item.lookupKey && isMonthlyLookupKey(item.lookupKey)) {
      for (const key of MODULES_BY_MONTHLY_KEY[item.lookupKey]) billed.add(key);
    }
  }
  return MODULE_KEYS.filter((key) => billed.has(key));
}

export function planOf(items: readonly Pick<SubscriptionItemSnapshot, "lookupKey">[]): "PACK" | "MODULES" {
  return items.some((item) => item.lookupKey === "pack_monthly") ? "PACK" : "MODULES";
}

export interface ModuleRow {
  module: ModuleKeyValue;
  status: ModuleStatusValue;
  overrideReason: string | null;
}

export interface ModuleChange {
  module: ModuleKeyValue;
  status: ModuleStatusValue;
}

/**
 * Cambios en `TenantModule` para que cuadren con la suscripción. Un módulo con `overrideReason`
 * (decisión del superadmin, PLT-09) no se toca: prevalece sobre el pago (BILL-09). Un módulo que
 * deja de pagarse pasa a CANCELED.
 */
export function moduleChanges(rows: readonly ModuleRow[], billed: readonly ModuleKeyValue[], target: ModuleStatusValue): ModuleChange[] {
  const byModule = new Map(rows.map((row) => [row.module, row]));
  const changes: ModuleChange[] = [];
  for (const key of MODULE_KEYS) {
    const row = byModule.get(key);
    if (row?.overrideReason) continue;
    if (billed.includes(key)) {
      if (row?.status !== target) changes.push({ module: key, status: target });
    } else if (row && row.status !== "CANCELED") {
      changes.push({ module: key, status: "CANCELED" });
    }
  }
  return changes;
}
