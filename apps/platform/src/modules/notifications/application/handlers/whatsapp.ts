import { prepareWhatsAppReminder } from "@/modules/reservations/application/whatsapp";
import { WHATSAPP_TEMPLATE_EVENT, WhatsAppDeliveryError } from "../../domain/whatsapp";
import { getWhatsAppSender } from "../../infra/whatsapp-sender";
import { NonRetryableError, requireString, type OutboxHandler } from "../outbox-handler";

/**
 * RES-20: mensajes de plantilla de WhatsApp por n8n. El evento guarda solo el id de la reserva (sin
 * teléfono): el mensaje se prepara al enviar, comprobando que sigue teniendo sentido. Un mensaje por
 * evento, con el id del evento como clave de idempotencia.
 */
export const whatsAppTemplateHandler: OutboxHandler = {
  async deliver(payload, { eventId, tenantId, whatsapp, now }) {
    if (!tenantId) throw new NonRetryableError("Mensaje de WhatsApp sin local");
    const kind = requireString(payload, "kind");
    if (kind !== "reservation.reminder") throw new NonRetryableError(`Mensaje de WhatsApp desconocido: ${kind}`);
    const sender = whatsapp === undefined ? getWhatsAppSender() : whatsapp;
    if (!sender) throw new NonRetryableError("WhatsApp sin configurar (faltan N8N_WEBHOOK_URL y N8N_WEBHOOK_SECRET)");

    const prepared = await prepareWhatsAppReminder(tenantId, requireString(payload, "reservationId"), now());
    if (!prepared.ok) throw new NonRetryableError(prepared.reason);
    try {
      await sender.send(prepared.message, { idempotencyKey: eventId });
    } catch (error) {
      if (error instanceof WhatsAppDeliveryError && !error.retryable) throw new NonRetryableError(error.message);
      throw error;
    }
  },
};

export const WHATSAPP_HANDLERS = { [WHATSAPP_TEMPLATE_EVENT]: whatsAppTemplateHandler } as const;
