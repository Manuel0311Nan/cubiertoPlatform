import { N8N_SIGNATURE_HEADER, N8N_TIMESTAMP_HEADER, signN8nRequest, WhatsAppDeliveryError, type WhatsAppSender, type WhatsAppTemplateMessage } from "../domain/whatsapp";

/**
 * RES-20: los mensajes de WhatsApp salen por n8n (00-plataforma, PLT-08). La petición lleva la
 * firma HMAC y el id del evento del outbox como clave de idempotencia: n8n no debe mandar dos
 * mensajes con la misma clave (`specs/anexos/n8n-whatsapp.md`).
 */
export class N8nWhatsAppSender implements WhatsAppSender {
  constructor(
    private readonly url: string,
    private readonly secret: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(message: WhatsAppTemplateMessage, { idempotencyKey }: { idempotencyKey: string }): Promise<void> {
    const body = JSON.stringify({ type: "whatsapp.template", idempotencyKey, ...message });
    const timestamp = String(Math.floor(this.now().getTime() / 1000));
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
          [N8N_TIMESTAMP_HEADER]: timestamp,
          [N8N_SIGNATURE_HEADER]: signN8nRequest(this.secret, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : "error de red";
      throw new WhatsAppDeliveryError(`No se pudo contactar con n8n (${reason})`, true);
    }
    if (!response.ok) {
      // n8n caído o Meta con límite: se reintenta. Un 4xx (firma, datos) no se arregla repitiendo.
      const retryable = response.status === 429 || response.status >= 500;
      throw new WhatsAppDeliveryError(`n8n respondió ${response.status}`, retryable);
    }
  }
}

/** En local y en tests, sin n8n: el mensaje sale en la consola (sin el teléfono completo). */
export class ConsoleWhatsAppSender implements WhatsAppSender {
  async send(message: WhatsAppTemplateMessage): Promise<void> {
    console.info(`\n[whatsapp] Para: ${message.to.slice(0, -4)}····\n[whatsapp] Plantilla: ${message.template}\n[whatsapp] Variables: ${message.params.join(" | ")}\n`);
  }
}

function n8nConfig(): { url: string; secret: string } | null {
  const url = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  return url && secret ? { url, secret } : null;
}

/**
 * ¿Se pueden mandar avisos por WhatsApp? Con n8n configurado, sí. Sin él, solo fuera de producción
 * (salen por la consola). En producción sin n8n no se ofrece la casilla ni se crean mensajes.
 */
export function isWhatsAppChannelReady(): boolean {
  return n8nConfig() !== null || process.env.NODE_ENV !== "production";
}

/** El emisor del canal; null si no está listo (producción sin n8n). */
export function getWhatsAppSender(): WhatsAppSender | null {
  const config = n8nConfig();
  if (config) return new N8nWhatsAppSender(config.url, config.secret);
  return process.env.NODE_ENV === "production" ? null : new ConsoleWhatsAppSender();
}

/** Secreto con el que n8n firma lo que devuelve; null si no está configurado. */
export function n8nWebhookSecret(): string | null {
  return process.env.N8N_WEBHOOK_SECRET || null;
}
