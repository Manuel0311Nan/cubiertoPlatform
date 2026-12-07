import { z } from "zod";
import { N8N_SIGNATURE_HEADER, N8N_TIMESTAMP_HEADER, verifyN8nRequest, whatsAppWebhookSecret } from "@/modules/notifications/application/whatsapp";
import { recordWhatsAppStatus } from "@/modules/reservations/application/whatsapp";
import { WHATSAPP_STATUSES } from "@/modules/reservations/domain/whatsapp";
import { reportException, reportProblem } from "@/observability/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lo que manda n8n por cada estado de un mensaje (`specs/anexos/n8n-whatsapp.md`). Sin datos personales. */
const statusSchema = z.object({
  type: z.literal("whatsapp.status"),
  /** Único por estado: `<wamid>:<estado>`. */
  id: z.string().min(1).max(200),
  /** La `idempotencyKey` que recibió n8n: el id del evento del outbox. */
  eventId: z.string().min(1).max(100),
  status: z.enum(WHATSAPP_STATUSES),
  errorCode: z.string().max(20).optional(),
});

/**
 * RES-20 (PLT-07): estado de los recordatorios por WhatsApp que devuelve n8n desde Meta. Firma HMAC
 * con `N8N_WEBHOOK_SECRET` y hora de hace menos de 5 minutos; firma mala → 400 y Sentry. Un estado
 * repetido se procesa una vez (ProcessedWebhook). El local sale del evento del outbox, no del cuerpo.
 */
export async function POST(request: Request) {
  const secret = whatsAppWebhookSecret();
  if (!secret) {
    reportProblem("Webhook de n8n sin N8N_WEBHOOK_SECRET");
    return new Response("Not configured", { status: 500 });
  }
  const body = await request.text();
  if (!verifyN8nRequest(secret, request.headers.get(N8N_TIMESTAMP_HEADER), request.headers.get(N8N_SIGNATURE_HEADER), body, new Date())) {
    reportProblem("Webhook de n8n con firma inválida", { tags: { webhook: "n8n" } });
    return new Response("Invalid signature", { status: 400 });
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return new Response("Invalid body", { status: 400 });
  }
  const parsed = statusSchema.safeParse(json);
  if (!parsed.success) return new Response("Invalid body", { status: 400 });

  try {
    const result = await recordWhatsAppStatus(parsed.data);
    if (parsed.data.status === "failed" && result === "recorded") {
      // Solo el código de Meta: nada del comensal (00-plataforma §9).
      reportProblem("WhatsApp: un recordatorio no se ha podido entregar", { tags: { webhook: "n8n", whatsappError: parsed.data.errorCode ?? "sin código" } });
    }
    return Response.json({ received: true, status: result });
  } catch (error) {
    reportException(error, { tags: { webhook: "n8n" } });
    return new Response("Error", { status: 500 });
  }
}
