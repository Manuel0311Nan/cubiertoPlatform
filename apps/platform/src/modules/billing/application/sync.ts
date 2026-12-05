import { Prisma, type TenantTransaction } from "@cubierto/db";
import type { ModuleKeyValue } from "@/modules/tenancy/domain/modules";
import type { InvoiceSnapshot, SubscriptionSnapshot } from "../domain/snapshots";
import {
  billedModules,
  isLiveSubscriptionStatus,
  moduleChanges,
  moduleStatusFor,
  nextPastDueSince,
  planOf,
  type ModuleChange,
} from "../domain/state";

/**
 * Aplica dentro de la transacción del local el estado completo de una suscripción leída de Stripe
 * (BILL-08: no se fía del orden de los eventos) y deja `TenantModule` como dice 05-pagos §5.
 */

export interface ApplyResult {
  skipped: boolean;
  changes: ModuleChange[];
}

export async function applySubscriptionSnapshot(
  tx: TenantTransaction,
  tenantId: string,
  snapshot: SubscriptionSnapshot,
  now: Date,
): Promise<ApplyResult> {
  const existing = await tx.subscription.findFirst();

  // Una suscripción vieja que se cancela no pisa a la viva del mismo local (una viva por local, 05-pagos §4).
  if (
    existing &&
    existing.stripeSubscriptionId !== snapshot.id &&
    isLiveSubscriptionStatus(existing.stripeStatus) &&
    !isLiveSubscriptionStatus(snapshot.status)
  ) {
    return { skipped: true, changes: [] };
  }

  const previousPastDue = existing?.stripeSubscriptionId === snapshot.id ? existing.pastDueSince : null;
  const pastDueSince = nextPastDueSince(snapshot.status, previousPastDue, now);
  const data = {
    stripeSubscriptionId: snapshot.id,
    stripeStatus: snapshot.status,
    plan: planOf(snapshot.items),
    currentPeriodEnd: snapshot.currentPeriodEnd,
    cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd,
    trialEnd: snapshot.trialEnd,
    pastDueSince,
    items: snapshot.items as unknown as Prisma.InputJsonValue,
    discount: snapshot.discount ? (snapshot.discount as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    paymentMethod: snapshot.paymentMethod ? (snapshot.paymentMethod as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
  };
  await tx.subscription.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });

  const changes = await syncModules(tx, tenantId, billedModules(snapshot.items), moduleStatusFor(snapshot.status, pastDueSince, now));
  return { skipped: false, changes };
}

/** Deja los módulos que paga la suscripción en `target` y los que ya no paga en CANCELED. */
export async function syncModules(
  tx: TenantTransaction,
  tenantId: string,
  billed: readonly ModuleKeyValue[],
  target: ReturnType<typeof moduleStatusFor>,
): Promise<ModuleChange[]> {
  const rows = await tx.tenantModule.findMany({ select: { module: true, status: true, overrideReason: true } });
  const changes = moduleChanges(rows, billed, target);
  for (const change of changes) {
    await tx.tenantModule.upsert({
      where: { tenantId_module: { tenantId, module: change.module } },
      create: { tenantId, module: change.module, status: change.status },
      update: { status: change.status },
    });
  }
  return changes;
}

export async function upsertInvoice(tx: TenantTransaction, tenantId: string, invoice: InvoiceSnapshot): Promise<void> {
  const data = {
    number: invoice.number,
    status: invoice.status,
    totalCents: invoice.totalCents,
    taxCents: invoice.taxCents,
    hostedUrl: invoice.hostedUrl,
    pdfUrl: invoice.pdfUrl,
    issuedAt: invoice.issuedAt,
  };
  await tx.billingInvoice.upsert({
    where: { stripeInvoiceId: invoice.id },
    create: { tenantId, stripeInvoiceId: invoice.id, ...data },
    update: data,
  });
}
