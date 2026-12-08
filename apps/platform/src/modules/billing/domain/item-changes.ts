import { catalogPrice, isMonthlyLookupKey, type MonthlyLookupKey } from "./catalog";
import type { SubscriptionItemSnapshot } from "./snapshots";

/**
 * Qué items quitar y qué cuotas añadir para que la suscripción quede con `targetKeys` (BILL-04 a
 * BILL-06). Los items que no son cuotas de módulo no se tocan.
 */
export function subscriptionItemChanges(
  current: readonly Pick<SubscriptionItemSnapshot, "stripeItemId" | "lookupKey">[],
  targetKeys: readonly MonthlyLookupKey[],
): { remove: string[]; add: MonthlyLookupKey[] } {
  const remove = current.filter((item) => item.lookupKey && isMonthlyLookupKey(item.lookupKey) && !targetKeys.includes(item.lookupKey));
  const present = new Set(current.map((item) => item.lookupKey));
  return {
    remove: remove.map((item) => item.stripeItemId),
    add: targetKeys.filter((key) => !present.has(key)),
  };
}

/** Items tras el cambio, como los dejaría Stripe (para el Stripe falso de los tests). */
export function itemsAfterChanges(
  current: readonly SubscriptionItemSnapshot[],
  targetKeys: readonly MonthlyLookupKey[],
  newItemId: (key: MonthlyLookupKey) => string,
): SubscriptionItemSnapshot[] {
  const { remove, add } = subscriptionItemChanges(current, targetKeys);
  return [
    ...current.filter((item) => !remove.includes(item.stripeItemId)),
    ...add.map((key) => ({
      stripeItemId: newItemId(key),
      lookupKey: key,
      unitAmountCents: catalogPrice(key).unitAmountCents,
      quantity: 1,
    })),
  ];
}
