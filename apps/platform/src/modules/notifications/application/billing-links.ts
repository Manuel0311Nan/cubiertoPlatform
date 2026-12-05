import { getSystemDb, Prisma } from "@cubierto/db";
import { INVITATION_EVENT } from "./handlers/invitation";
import { payloadOf } from "./outbox-handler";

/**
 * BILL-03: añade el enlace de pago del alta al email de invitación que aún no ha salido. Lo llama el
 * alta de un local (PLT-01) después de crear el Checkout y antes de enviar la invitación.
 * Devuelve false si el email ya no está pendiente (entonces el enlace solo se ve en el panel).
 *
 * systemDb, como el resto del outbox (outbox.ts): el evento es de un local recién creado por el superadmin.
 */
export async function attachPaymentLinkToInvitation(eventId: string, payment: { url: string; expiresAt: Date }): Promise<boolean> {
  const db = getSystemDb();
  const event = await db.outboxEvent.findUnique({ where: { id: eventId } });
  if (!event || event.type !== INVITATION_EVENT || event.status !== "PENDING") return false;
  const payload = { ...payloadOf(event), paymentUrl: payment.url, paymentExpiresAt: payment.expiresAt.toISOString() };
  const updated = await db.outboxEvent.updateMany({
    where: { id: eventId, status: "PENDING" },
    data: { payload: payload as Prisma.InputJsonValue },
  });
  return updated.count === 1;
}
