import { es } from "@/i18n/es";
import type { EmailMessage } from "../email";
import { actionEmailHtml } from "./layout";

/** Emails de cobros (05-pagos §5): bienvenida, cobro fallido y avisos al superadmin. */

const t = es.billing.email;

function message(to: string, subject: string, title: string, body: string, cta: string, url: string, footer: string): EmailMessage {
  const text = [title, "", body, "", url, "", footer].join("\n");
  return { to, subject, text, html: actionEmailHtml({ title, body, cta, url, fallback: t.fallback, footer }) };
}

export function billingWelcomeEmail(input: { to: string; tenantName: string; url: string }): EmailMessage {
  const w = t.welcome;
  return message(input.to, w.subject(input.tenantName), w.title, w.body(input.tenantName), w.cta, input.url, t.footer);
}

export function billingPaymentFailedEmail(input: { to: string; tenantName: string; url: string }): EmailMessage {
  const f = t.paymentFailed;
  return message(input.to, f.subject(input.tenantName), f.title, f.body(input.tenantName), f.cta, input.url, t.footer);
}

export function billingAdminAlertEmail(input: { to: string; tenantName: string; kind: string; url: string }): EmailMessage {
  const a = t.adminAlert;
  return message(input.to, a.subject(input.tenantName, input.kind), a.title(input.kind), a.body(input.tenantName, input.kind), a.cta, input.url, a.footer);
}
