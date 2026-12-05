import { prepareReservationNotice } from "@/modules/reservations/application/notices";
import { RESERVATION_EVENTS, type ReservationEventType } from "@/modules/reservations/domain/notices";
import { NonRetryableError, requireString, type OutboxHandler } from "../outbox-handler";

/**
 * RES-03 a RES-06 y RES-19: emails de reservas. El evento solo guarda el id de la reserva; los
 * datos se leen al enviar (y se comprueba que el aviso sigue teniendo sentido) en el módulo de
 * reservas. Un email por destinatario, cada uno con su clave de idempotencia.
 */
function reservationHandler(type: ReservationEventType): OutboxHandler {
  return {
    async deliver(payload, { eventId, tenantId, email, now }) {
      if (!tenantId) throw new NonRetryableError("Evento de reservas sin local");
      const prepared = await prepareReservationNotice(type, tenantId, requireString(payload, "reservationId"), now());
      if (!prepared.ok) throw new NonRetryableError(prepared.reason);
      for (const { key, message } of prepared.emails) await email.send(message, { idempotencyKey: `${eventId}:${key}` });
    },
  };
}

export const RESERVATION_HANDLERS: Readonly<Record<string, OutboxHandler>> = Object.fromEntries(
  Object.values(RESERVATION_EVENTS).map((type) => [type, reservationHandler(type)]),
);
