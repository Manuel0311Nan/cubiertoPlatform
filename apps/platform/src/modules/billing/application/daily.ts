import { getSystemDb, getTenantDb, type Prisma } from "@cubierto/db";
import { dispatchOutboxEvent } from "@/modules/notifications/application/outbox";
import { reportException } from "@/observability/report";
import { BILLING_ADMIN_ALERT_EVENT, type BillingAdminAlertPayload } from "../domain/events";
import { moduleStatusFor, PAST_DUE_GRACE_DAYS } from "../domain/state";
import type { SubscriptionItemSnapshot } from "../domain/snapshots";
import { modulesInUse, syncModules } from "./sync";

/**
 * BILL-09 · Tarea diaria: un local con la suscripción sin pagar desde hace más de 14 días pasa sus
 * módulos a SUSPENDED y se avisa al superadmin. La llama el cron diario (`/api/cron/daily`, PLT-08).
 * Un fallo en un local no para a los demás.
 *
 * systemDb solo para encontrar los locales afectados (proceso que recorre todos, packages/db/README.md);
 * los cambios de cada uno, con getTenantDb.
 */
export async function runBillingDailyTasks(now: Date = new Date()): Promise<{ suspended: number; failed: number }> {
  const limit = new Date(now.getTime() - PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000);
  const due = await getSystemDb().subscription.findMany({
    where: { pastDueSince: { lt: limit }, stripeStatus: { in: ["past_due", "incomplete"] } },
    select: { tenantId: true, tenant: { select: { name: true } } },
  });

  let suspended = 0;
  let failed = 0;
  for (const { tenantId, tenant } of due) {
    try {
      const eventId = await getTenantDb(tenantId).$tenantTransaction(async (tx) => {
        const subscription = await tx.subscription.findFirst();
        if (!subscription) return null;
        const items = subscription.items as unknown as SubscriptionItemSnapshot[];
        const target = moduleStatusFor(subscription.stripeStatus, subscription.pastDueSince, now);
        const changes = await syncModules(tx, tenantId, await modulesInUse(tx, items, now), target);
        if (!changes.some((change) => change.status === "SUSPENDED")) return null;
        const event = await tx.outboxEvent.create({
          data: {
            tenantId,
            type: BILLING_ADMIN_ALERT_EVENT,
            payload: { tenantId, tenantName: tenant.name, kind: "SUSPENDED" } satisfies BillingAdminAlertPayload as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
        return event.id;
      });
      if (eventId) {
        suspended += 1;
        await dispatchOutboxEvent(eventId);
      }
    } catch (error) {
      failed += 1;
      reportException(error, { tenantId, tags: { billing: "daily" } });
    }
  }
  return { suspended, failed };
}
