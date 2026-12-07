import { isWhatsAppChannelReady, n8nWebhookSecret } from "../infra/whatsapp-sender";

/**
 * RES-20: lo que otros módulos necesitan saber del canal de WhatsApp, sin importar el `infra/` de
 * notifications (CLAUDE.md §6.9).
 */

/** ¿Se pueden mandar avisos por WhatsApp ahora? En producción, solo con n8n configurado. */
export function whatsAppChannelReady(): boolean {
  return isWhatsAppChannelReady();
}

/** Secreto compartido con n8n para verificar lo que devuelve; null si falta. */
export function whatsAppWebhookSecret(): string | null {
  return n8nWebhookSecret();
}

export { WHATSAPP_TEMPLATE_EVENT, verifyN8nRequest, N8N_SIGNATURE_HEADER, N8N_TIMESTAMP_HEADER } from "../domain/whatsapp";
