import { getSystemDb, getTenantDb } from "@cubierto/db";
import { MODULE_KEYS, type ModuleKeyValue, type ModuleStatusValue } from "@/modules/tenancy/domain/modules";
import { checkoutRequestSchema } from "../domain/plan";
import type { SubscriptionItemSnapshot } from "../domain/snapshots";
import { billedModules, isLiveSubscriptionStatus, moduleStatusFor } from "../domain/state";
import { findPendingCheckout, type PendingCheckout } from "./checkout";
import { subscriptionView, type BillingInvoiceRow, type SubscriptionView } from "./overview";

/**
 * Superadmin mínimo de cobros (PLT-09 y BILL-12, parte): ver el pago de un local y suspender o
 * reactivar un módulo a mano con motivo. El resto de BILL-12 (total recurrente, impersonación…)
 * llega en la ola 4.
 */

export interface AdminModuleRow {
  module: ModuleKeyValue;
  status: ModuleStatusValue | null;
  overrideReason: string | null;
}

export interface TenantBillingAdmin {
  tenant: { id: string; name: string; slug: string; stripeCustomerId: string | null; billingName: string | null; billingTaxId: string | null };
  modules: AdminModuleRow[];
  subscription: SubscriptionView | null;
  stripeStatus: string | null;
  pendingCheckout: PendingCheckout | null;
  lastInvoice: BillingInvoiceRow | null;
  ownerEmail: string | null;
  /** Último descuento en el alta que se ha aplicado de verdad (BILL-11). */
  setupDiscount: { totalCents: number; fullCents: number; at: Date } | null;
}

/** systemDb para el local (tabla de plataforma, superadmin); sus datos, con getTenantDb. */
export async function getTenantBillingAdmin(tenantId: string, now: Date = new Date()): Promise<TenantBillingAdmin | null> {
  const tenant = await getSystemDb().tenant.findFirst({
    where: { id: tenantId, deletedAt: null },
    select: { id: true, name: true, slug: true, stripeCustomerId: true, billingName: true, billingTaxId: true },
  });
  if (!tenant) return null;
  const db = getTenantDb(tenantId);
  const [rows, subscription, pendingCheckout, lastInvoice, invitation, completed] = await Promise.all([
    db.tenantModule.findMany({ select: { module: true, status: true, overrideReason: true } }),
    db.subscription.findFirst(),
    findPendingCheckout(tenantId, now),
    db.billingInvoice.findFirst({
      where: { status: { not: "draft" } },
      orderBy: { issuedAt: "desc" },
      select: { id: true, number: true, status: true, totalCents: true, issuedAt: true, pdfUrl: true, hostedUrl: true },
    }),
    db.invitation.findFirst({ where: { role: "OWNER" }, orderBy: { createdAt: "desc" }, select: { email: true } }),
    db.billingCheckout.findMany({ where: { status: "COMPLETED" }, orderBy: { completedAt: "desc" }, select: { request: true, completedAt: true } }),
  ]);
  const byModule = new Map(rows.map((row) => [row.module, row]));
  const live = subscription && isLiveSubscriptionStatus(subscription.stripeStatus);
  return {
    tenant,
    modules: MODULE_KEYS.map((module) => ({
      module,
      status: byModule.get(module)?.status ?? null,
      overrideReason: byModule.get(module)?.overrideReason ?? null,
    })),
    subscription: live ? subscriptionView(subscription, now) : null,
    stripeStatus: subscription?.stripeStatus ?? null,
    pendingCheckout: live ? null : pendingCheckout,
    lastInvoice,
    ownerEmail: invitation?.email ?? null,
    setupDiscount: lastSetupDiscount(completed),
  };
}

function lastSetupDiscount(completed: { request: unknown; completedAt: Date | null }[]): TenantBillingAdmin["setupDiscount"] {
  for (const { request, completedAt } of completed) {
    const parsed = checkoutRequestSchema.safeParse(request);
    if (!parsed.success || !completedAt) continue;
    const { setupCents, setupFullCents } = parsed.data;
    if (setupCents !== undefined && setupFullCents !== undefined) return { totalCents: setupCents, fullCents: setupFullCents, at: completedAt };
  }
  return null;
}

export type ModuleOverrideAction = "SUSPEND" | "ACTIVATE" | "RELEASE";

/**
 * PLT-09: el superadmin suspende o activa un módulo con motivo obligatorio (queda en `overrideReason`
 * y prevalece sobre el pago, BILL-09), o lo devuelve al estado que diga la suscripción ("RELEASE").
 * Cada cambio queda en `AuditLog`.
 */
export async function setModuleOverride(input: {
  tenantId: string;
  module: ModuleKeyValue;
  action: ModuleOverrideAction;
  reason: string | null;
  actorUserId: string;
  now?: Date;
}): Promise<{ ok: true; status: ModuleStatusValue | null } | { ok: false; code: "REASON_REQUIRED" }> {
  const { tenantId, module, action } = input;
  const reason = input.reason?.trim() ?? "";
  if (action !== "RELEASE" && reason.length < 3) return { ok: false, code: "REASON_REQUIRED" };
  const now = input.now ?? new Date();

  return getTenantDb(tenantId).$tenantTransaction(async (tx) => {
    let status: ModuleStatusValue | null;
    if (action === "RELEASE") {
      const subscription = await tx.subscription.findFirst();
      const billed = subscription ? billedModules(subscription.items as unknown as SubscriptionItemSnapshot[]) : [];
      status =
        subscription && billed.includes(module) ? moduleStatusFor(subscription.stripeStatus, subscription.pastDueSince, now) : "CANCELED";
      const existing = await tx.tenantModule.findFirst({ where: { module }, select: { module: true } });
      if (existing) {
        await tx.tenantModule.update({
          where: { tenantId_module: { tenantId, module } },
          data: { status, overrideReason: null },
        });
      } else {
        status = null;
      }
    } else {
      status = action === "SUSPEND" ? "SUSPENDED" : "ACTIVE";
      await tx.tenantModule.upsert({
        where: { tenantId_module: { tenantId, module } },
        create: { tenantId, module, status, overrideReason: reason },
        update: { status, overrideReason: reason },
      });
    }
    await tx.auditLog.create({
      data: { tenantId, actorUserId: input.actorUserId, action: "module.override", data: { module, action, reason: reason || null, status } },
    });
    return { ok: true as const, status };
  });
}

/** Columna "Pago" de la lista de locales (D20). */
export type PaymentSummary = "NONE" | "COURTESY" | "PENDING" | "OK" | "TRIAL" | "PAST_DUE" | "SUSPENDED" | "CANCELED";

export function paymentSummary(input: {
  stripeStatus: string | null;
  pastDueSince: Date | null;
  hasOpenCheckout: boolean;
  hasCourtesy: boolean;
  now: Date;
}): PaymentSummary {
  const { stripeStatus } = input;
  if (stripeStatus && isLiveSubscriptionStatus(stripeStatus)) {
    const status = moduleStatusFor(stripeStatus, input.pastDueSince, input.now);
    if (status === "ACTIVE") return stripeStatus === "trialing" ? "TRIAL" : "OK";
    if (status === "PAST_DUE") return "PAST_DUE";
    return "SUSPENDED";
  }
  if (input.hasOpenCheckout) return "PENDING";
  if (input.hasCourtesy) return "COURTESY";
  if (stripeStatus) return "CANCELED";
  return "NONE";
}
