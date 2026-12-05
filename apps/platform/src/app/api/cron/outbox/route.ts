import { processDueOutboxEvents } from "@/modules/notifications/application/outbox";

export const dynamic = "force-dynamic";

/**
 * PLT-08: barrido del outbox, protegido con `Authorization: Bearer <CRON_SECRET>`.
 *
 * Sin programar en vercel.json: el barrido diario lo hace `/api/cron/daily` (PLT-08, "Envíos sin
 * cron cada minuto"). Esta ruta queda para llamarla a mano con el secreto.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  return Response.json(await processDueOutboxEvents());
}
