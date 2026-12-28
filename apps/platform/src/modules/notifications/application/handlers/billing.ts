import { getSystemDb, getTenantDb } from "@cubierto/db";
import {
  BILLING_ADMIN_ALERT_EVENT,
  BILLING_PAYMENT_FAILED_EVENT,
  BILLING_SITE_ADDED_EVENT,
  BILLING_SITE_SETUP_LINK_EVENT,
  BILLING_WELCOME_EVENT,
} from "@/modules/billing/domain/events";
import { siteSetupCents } from "@/modules/billing/application/checkout";
import { formatEuros } from "@/modules/billing/domain/amounts";
import {
  billingAdminAlertEmail,
  billingPaymentFailedEmail,
  billingSiteAddedEmail,
  billingSiteSetupLinkEmail,
  billingWelcomeEmail,
} from "../../domain/templates/billing-emails";
import type { EmailMessage } from "../../domain/email";
import { NonRetryableError, requireString, type OutboxHandler, type OutboxHandlerContext } from "../outbox-handler";

/** Emails de cobros (05-pagos §5, BILL-03 y BILL-09). Los escribe `billing` en la transacción del webhook. */

function appLink(path: string): string {
  return `${process.env.BETTER_AUTH_URL ?? ""}${path}`;
}

/** Responsables activos del local (PLT-03): emails que se leen al enviar, no al guardar el evento. */
async function ownerEmails(tenantId: string): Promise<{ id: string; email: string }[]> {
  const owners = await getTenantDb(tenantId).membership.findMany({ where: { role: "OWNER", deletedAt: null }, select: { userId: true } });
  if (owners.length === 0) {
    // Aún no ha aceptado la invitación: al email invitado.
    const invitation = await getTenantDb(tenantId).invitation.findFirst({
      where: { role: "OWNER", revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true },
    });
    return invitation ? [invitation] : [];
  }
  return getSystemDb().user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { id: true, email: true } });
}

async function sendToAll(
  recipients: { id: string; email: string }[],
  build: (to: string) => EmailMessage,
  { eventId, email }: OutboxHandlerContext,
): Promise<void> {
  if (recipients.length === 0) throw new NonRetryableError("No hay a quién enviar el aviso");
  for (const recipient of recipients) {
    // Una clave por destinatario: si un reintento repite a uno, Resend no lo duplica.
    await email.send(build(recipient.email), { idempotencyKey: `${eventId}:${recipient.id}` });
  }
}

const welcomeHandler: OutboxHandler = {
  async deliver(payload, context) {
    const tenantId = requireString(payload, "tenantId");
    const tenantName = requireString(payload, "tenantName");
    const url = appLink("/panel/ajustes/plan");
    await sendToAll(await ownerEmails(tenantId), (to) => billingWelcomeEmail({ to, tenantName, url }), context);
  },
};

const siteSetupLinkHandler: OutboxHandler = {
  async deliver(payload, context) {
    const tenantId = requireString(payload, "tenantId");
    const tenantName = requireString(payload, "tenantName");
    const checkout = await getTenantDb(tenantId).billingCheckout.findFirst({
      where: { id: requireString(payload, "checkoutId"), status: "OPEN", expiresAt: { gt: new Date() } },
      select: { url: true, request: true },
    });
    const url = checkout?.url;
    // Pagado, caducado o sustituido por otro entre medias: no se manda un enlace que ya no vale.
    if (!url) throw new NonRetryableError("El enlace de pago de la web ya no vale");
    const setup = formatEuros(siteSetupCents(checkout.request));
    await sendToAll(await ownerEmails(tenantId), (to) => billingSiteSetupLinkEmail({ to, tenantName, setup, url }), context);
  },
};

const siteAddedHandler: OutboxHandler = {
  async deliver(payload, context) {
    const tenantId = requireString(payload, "tenantId");
    const tenantName = requireString(payload, "tenantName");
    if (typeof payload.monthlyCents !== "number") throw new NonRetryableError("Falta la cuota");
    const fee = formatEuros(payload.monthlyCents);
    const url = appLink("/panel/ajustes/plan");
    await sendToAll(await ownerEmails(tenantId), (to) => billingSiteAddedEmail({ to, tenantName, fee, free: payload.free === true, url }), context);
  },
};

const paymentFailedHandler: OutboxHandler = {
  async deliver(payload, context) {
    const tenantId = requireString(payload, "tenantId");
    const tenantName = requireString(payload, "tenantName");
    const url = typeof payload.payUrl === "string" && payload.payUrl ? payload.payUrl : appLink("/panel/ajustes/plan");
    await sendToAll(await ownerEmails(tenantId), (to) => billingPaymentFailedEmail({ to, tenantName, url }), context);
  },
};

const adminAlertHandler: OutboxHandler = {
  async deliver(payload, context) {
    const tenantId = requireString(payload, "tenantId");
    const tenantName = requireString(payload, "tenantName");
    const kind = requireString(payload, "kind");
    const admins = await getSystemDb().user.findMany({ where: { isSuperadmin: true }, select: { id: true, email: true } });
    const url = appLink(`/admin/locales/${tenantId}`);
    await sendToAll(admins, (to) => billingAdminAlertEmail({ to, tenantName, kind, url }), context);
  },
};

export const BILLING_HANDLERS: Readonly<Record<string, OutboxHandler>> = {
  [BILLING_WELCOME_EVENT]: welcomeHandler,
  [BILLING_SITE_SETUP_LINK_EVENT]: siteSetupLinkHandler,
  [BILLING_SITE_ADDED_EVENT]: siteAddedHandler,
  [BILLING_PAYMENT_FAILED_EVENT]: paymentFailedHandler,
  [BILLING_ADMIN_ALERT_EVENT]: adminAlertHandler,
};
