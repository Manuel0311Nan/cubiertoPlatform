import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Canal de WhatsApp (RES-20, PLT-08): la plataforma no habla con Meta. Manda a n8n un mensaje de
 * plantilla ya aprobada con sus variables, firmado con HMAC; n8n llama a la Cloud API de Meta desde
 * el número de avisos de Cubierto y devuelve el estado por `/api/webhooks/n8n`, firmado igual.
 * Contrato completo: `specs/anexos/n8n-whatsapp.md`.
 */

/** Tipo de evento del outbox de los mensajes de plantilla de WhatsApp. */
export const WHATSAPP_TEMPLATE_EVENT = "whatsapp.template";

/** Mensaje de plantilla: Meta solo deja escribir primero con una plantilla aprobada. */
export interface WhatsAppTemplateMessage {
  /** Teléfono del destinatario en E.164 (`+34612345678`). */
  to: string;
  /** Nombre de la plantilla aprobada en Meta, p. ej. `reserva_recordatorio`. */
  template: string;
  /** Idioma de la plantilla en Meta. */
  language: "es";
  /** Variables del cuerpo en orden ({{1}}, {{2}}…). */
  params: string[];
}

export interface WhatsAppSender {
  /** `idempotencyKey` (el id del evento del outbox) evita mandar dos veces el mismo mensaje. */
  send(message: WhatsAppTemplateMessage, options: { idempotencyKey: string }): Promise<void>;
}

/** Fallo al pasar el mensaje a n8n. `retryable` como en `EmailDeliveryError`. */
export class WhatsAppDeliveryError extends Error {
  override name = "WhatsAppDeliveryError";

  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

// ─── Firma de las peticiones entre la plataforma y n8n ─────────────────────

/** Cabeceras de la firma, en las dos direcciones. */
export const N8N_SIGNATURE_HEADER = "x-cubierto-signature";
export const N8N_TIMESTAMP_HEADER = "x-cubierto-timestamp";

/** Una petición firmada vale 5 minutos: una copia capturada no se puede repetir más tarde. */
export const N8N_SIGNATURE_TOLERANCE_MS = 5 * 60_000;

/** `sha256=<hex>` del HMAC-SHA256 de `<timestamp>.<cuerpo>` con el secreto compartido. */
export function signN8nRequest(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** Comprueba la firma y que la hora (segundos Unix) está dentro del margen. */
export function verifyN8nRequest(secret: string, timestamp: string | null, signature: string | null, body: string, now: Date): boolean {
  if (!timestamp || !signature || !/^\d{9,11}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() - Number(timestamp) * 1000) > N8N_SIGNATURE_TOLERANCE_MS) return false;
  const expected = Buffer.from(signN8nRequest(secret, timestamp, body));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}
