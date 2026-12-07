import { AI_BUDGET_EVENT, aiBudgetHandler } from "./handlers/ai-budget";
import { BILLING_HANDLERS } from "./handlers/billing";
import { INVITATION_EVENT, invitationHandler } from "./handlers/invitation";
import { RESERVATION_HANDLERS } from "./handlers/reservations";
import { WHATSAPP_HANDLERS } from "./handlers/whatsapp";
import type { OutboxHandler } from "./outbox-handler";

/**
 * Tipos de evento del outbox y cómo se entrega cada uno (PLT-08). Un tipo que no esté aquí
 * queda FAILED al enviarse. El enlace de entrada no va por el outbox (PLT-02).
 *
 * Reservas (RES-03 a RES-06 y RES-19): `reservation.*`, en `handlers/reservations.ts`.
 * WhatsApp (RES-20): `whatsapp.template`, en `handlers/whatsapp.ts` (por n8n).
 */
export const OUTBOX_HANDLERS: Readonly<Record<string, OutboxHandler>> = {
  [INVITATION_EVENT]: invitationHandler,
  [AI_BUDGET_EVENT]: aiBudgetHandler,
  ...RESERVATION_HANDLERS,
  ...WHATSAPP_HANDLERS,
  // Cobros (05-pagos §5): billing.welcome, billing.payment_failed, billing.admin_alert.
  ...BILLING_HANDLERS,
};
